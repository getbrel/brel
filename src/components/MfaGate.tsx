import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Copy, Fingerprint, KeyRound, LogOut, ShieldCheck, Smartphone, X } from 'lucide-react';
import { renderSVG } from 'uqr';
import {
  beginPasskeyAuth,
  beginPasskeyRegister,
  fetchMfaStatus,
  finishPasskeyAuth,
  finishPasskeyRegister,
  startTotpSetup,
  verifyRecoveryCode,
  verifyTotpChallenge,
  verifyTotpSetup,
  type MfaStatusResponse,
  type SessionUser,
} from '../api.js';

interface MfaGateProps {
  user: SessionUser;
  variant?: 'fullscreen' | 'modal';
  reason?: string;
  onVerified: (user: SessionUser) => void;
  onCancel?: () => void;
  onLogout?: () => void;
}

export function MfaGate({
  user,
  variant = 'fullscreen',
  reason,
  onVerified,
  onCancel,
  onLogout,
}: MfaGateProps) {
  const [status, setStatus] = useState<MfaStatusResponse | null>(null);
  const [enrollTab, setEnrollTab] = useState<'passkey' | 'totp'>('totp');
  const [verifyTab, setVerifyTab] = useState<'passkey' | 'totp' | 'recovery'>('totp');

  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [passkeyName, setPasskeyName] = useState('This Device');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [pendingUser, setPendingUser] = useState<SessionUser | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchMfaStatus()
      .then((res) => {
        setStatus(res);
        if (res.passkeys.length > 0 && !res.totpEnabled) {
          setVerifyTab('passkey');
        }
      })
      .catch(() => {});
  }, []);

  const qrSvg = useMemo(() => {
    if (!otpauthUri) return '';
    return renderSVG(otpauthUri, { pixelSize: 5, border: 2 });
  }, [otpauthUri]);

  async function handleStartTotp() {
    setError(null);
    setBusy(true);
    try {
      const data = await startTotpSetup();
      setTotpSecret(data.secret);
      setOtpauthUri(data.otpauthUri);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start authenticator setup.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyTotpSetup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await verifyTotpSetup(code);
      setRecoveryCodes(res.recoveryCodes);
      setPendingUser(res.user);
      setCode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid 6-digit code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEnrollPasskey() {
    setError(null);
    setBusy(true);
    try {
      const { options } = await beginPasskeyRegister();
      const att = await startRegistration({
        optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]['optionsJSON'],
      });
      const res = await finishPasskeyRegister(att, passkeyName.trim() || 'Device Passkey');
      if (res.recoveryCodes && res.recoveryCodes.length > 0) {
        setRecoveryCodes(res.recoveryCodes);
        setPendingUser(res.user);
      } else {
        onVerified(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey registration failed or was canceled.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyPasskey() {
    setError(null);
    setBusy(true);
    try {
      const { challengeId, options } = await beginPasskeyAuth();
      const assertion = await startAuthentication({
        optionsJSON: options as unknown as Parameters<typeof startAuthentication>[0]['optionsJSON'],
      });
      const res = await finishPasskeyAuth(challengeId, assertion);
      onVerified(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyChallenge(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (verifyTab === 'recovery') {
        const res = await verifyRecoveryCode(code);
        onVerified(res.user);
      } else {
        const res = await verifyTotpChallenge(code);
        onVerified(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function copyCodes() {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopiedCodes(true);
      window.setTimeout(() => setCopiedCodes(false), 1800);
    } catch {}
  }

  const isModal = variant === 'modal';
  const wrapShell = (card: React.ReactNode) =>
    isModal ? (
      <div
        className="stepup-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="2-step verification"
        onClick={(e) => {
          if (e.target === e.currentTarget && onCancel) onCancel();
        }}
      >
        {card}
      </div>
    ) : (
      <div className="landing-shell" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {card}
      </div>
    );

  if (recoveryCodes && pendingUser) {
    return wrapShell(
      <div id="mfa-recovery-codes-card" className={`surface-card ${isModal ? 'stepup-modal' : ''}`} style={{ maxWidth: 480, width: '100%', display: 'grid', gap: 16 }}>
          <div>
            <span className="pill-yes" style={{ marginBottom: 8 }}>
              <ShieldCheck size={12} /> 2-Step Protection On
            </span>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22, fontWeight: 700 }}>Save your backup codes</h1>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              Keep these somewhere safe. Each code unlocks your account once if you ever switch phones.
            </p>
          </div>

          <div
            data-clarity-mask="true"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 8,
              padding: 14,
              borderRadius: 'var(--r-md)',
              border: '1px solid var(--line)',
              background: 'var(--app-canvas)',
            }}
          >
            {recoveryCodes.map((c) => (
              <code key={c} className="mono" style={{ fontSize: 13.5, fontWeight: 600, textAlign: 'center', border: 'none', background: 'none', padding: 2 }}>
                {c}
              </code>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => void copyCodes()}>
              {copiedCodes ? <Check size={15} /> : <Copy size={15} />}
              {copiedCodes ? 'Copied!' : 'Copy codes'}
            </button>
            <button
              id="mfa-recovery-continue-btn"
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              onClick={() => onVerified(pendingUser)}
            >
              I&apos;ve saved them — Continue
            </button>
          </div>
        </div>
    );
  }

  const enrolled = status ? status.mfaEnrolled : user.mfaEnrolled;

  return wrapShell(
      <div id="mfa-gate-card" className={`surface-card ${isModal ? 'stepup-modal' : ''}`} style={{ maxWidth: 480, width: '100%', display: 'grid', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <span className="pill-amber" style={{ marginBottom: 6 }}>
              <ShieldCheck size={12} /> {isModal ? '2-step check' : '2-step protection'}
            </span>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22, fontWeight: 700 }}>
              {enrolled ? "Confirm it's you" : 'Protect your Brel account'}
            </h1>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              {reason ? (
                <>
                  <strong>{reason}</strong>{' '}
                </>
              ) : (
                <>
                  Signed in as <strong>{user.email}</strong>.{' '}
                </>
              )}
              {enrolled
                ? 'Confirm with Face ID, your authenticator app, or a backup code to continue.'
                : 'Turn on free 2-step protection once to keep store keys, domains, and billing safe.'}
            </p>
          </div>
          {isModal && onCancel ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} aria-label="Close">
              <X size={16} />
            </button>
          ) : onLogout ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout} title="Sign out">
              <LogOut size={14} />
            </button>
          ) : null}
        </div>

        {error && (
          <div
            role="alert"
            style={{
              border: '1px solid var(--danger-ink)',
              borderRadius: 10,
              padding: '10px 12px',
              background: 'rgba(180, 35, 24, 0.06)',
              fontSize: 13,
              color: 'var(--danger-ink)',
              fontWeight: 500,
            }}
          >
            {error}
          </div>
        )}

        {!enrolled ? (
          <>
            <div className="segmented" role="tablist" style={{ width: '100%' }}>
              <button
                type="button"
                role="tab"
                aria-selected={enrollTab === 'totp'}
                className={`seg-btn ${enrollTab === 'totp' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setEnrollTab('totp');
                  setError(null);
                }}
              >
                <Smartphone size={14} /> Authenticator App
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={enrollTab === 'passkey'}
                className={`seg-btn ${enrollTab === 'passkey' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setEnrollTab('passkey');
                  setError(null);
                }}
              >
                <Fingerprint size={14} /> Face ID / Passkey
              </button>
            </div>

            {enrollTab === 'totp' ? (
              !totpSecret ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                    Works with Google Authenticator, Apple Passwords, or 1Password — completely free.
                  </p>
                  <button
                    id="mfa-start-totp-btn"
                    type="button"
                    className="btn btn-primary btn-full"
                    disabled={busy}
                    onClick={() => void handleStartTotp()}
                  >
                    {busy ? 'Loading…' : 'Show QR Code'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleVerifyTotpSetup} style={{ display: 'grid', gap: 12 }}>
                  <div
                    data-clarity-mask="true"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 10,
                      padding: 14,
                      background: '#fff',
                      borderRadius: 'var(--r-md)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <div
                      aria-label="Authenticator QR code"
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      Can&apos;t scan? Enter this code:
                    </span>
                    <code
                      id="mfa-totp-secret"
                      data-otpauth={otpauthUri ?? ''}
                      className="mono"
                      style={{ fontSize: 12.5, wordBreak: 'break-all', textAlign: 'center', userSelect: 'all' }}
                    >
                      {totpSecret}
                    </code>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="mfa-setup-code">
                      Enter 6-digit code from your app
                    </label>
                    <input
                      id="mfa-setup-code"
                      className="input mono"
                      inputMode="numeric"
                      pattern="[0-9\s]{6,8}"
                      placeholder="123456"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      required
                      autoFocus
                    />
                  </div>

                  <button
                    id="mfa-verify-setup-btn"
                    type="submit"
                    className="btn btn-primary btn-full"
                    disabled={busy}
                  >
                    {busy ? 'Checking…' : 'Confirm & Continue'}
                  </button>
                </form>
              )
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  Unlock with Face ID, Touch ID, or your device PIN — and sign in with one tap next time.
                </p>
                <div className="field-group">
                  <label className="field-label" htmlFor="mfa-passkey-name">
                    Device name
                  </label>
                  <input
                    id="mfa-passkey-name"
                    className="input"
                    value={passkeyName}
                    onChange={(e) => setPasskeyName(e.target.value)}
                    placeholder="My Laptop"
                  />
                </div>
                <button
                  id="mfa-enroll-passkey-btn"
                  type="button"
                  className="btn btn-primary btn-full"
                  disabled={busy}
                  onClick={() => void handleEnrollPasskey()}
                >
                  <Fingerprint size={16} />
                  {busy ? 'Waiting for device…' : 'Set Up Passkey'}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="segmented" role="tablist" style={{ width: '100%' }}>
              {(!status || status.passkeys.length > 0) && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={verifyTab === 'passkey'}
                  className={`seg-btn ${verifyTab === 'passkey' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setVerifyTab('passkey');
                    setError(null);
                  }}
                >
                  <Fingerprint size={14} /> Face ID / Passkey
                </button>
              )}
              {(!status || status.totpEnabled) && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={verifyTab === 'totp'}
                  className={`seg-btn ${verifyTab === 'totp' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setVerifyTab('totp');
                    setError(null);
                  }}
                >
                  <Smartphone size={14} /> Authenticator App
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={verifyTab === 'recovery'}
                className={`seg-btn ${verifyTab === 'recovery' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setVerifyTab('recovery');
                  setError(null);
                }}
              >
                <KeyRound size={14} /> Backup Code
              </button>
            </div>

            {verifyTab === 'passkey' ? (
              <button
                id="mfa-verify-passkey-btn"
                type="button"
                className="btn btn-primary btn-full"
                disabled={busy}
                onClick={() => void handleVerifyPasskey()}
              >
                <Fingerprint size={16} />
                {busy ? 'Waiting for device…' : 'Continue with Face ID / Passkey'}
              </button>
            ) : (
              <form onSubmit={handleVerifyChallenge} style={{ display: 'grid', gap: 12 }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="mfa-challenge-code">
                    {verifyTab === 'recovery' ? 'Backup code' : '6-digit code from your app'}
                  </label>
                  <input
                    id="mfa-challenge-code"
                    className="input mono"
                    placeholder={verifyTab === 'recovery' ? 'XXXX-XXXX' : '123456'}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
                <button
                  id="mfa-verify-submit-btn"
                  type="submit"
                  className="btn btn-primary btn-full"
                  disabled={busy}
                >
                  {busy ? 'Checking…' : isModal ? 'Verify & Continue' : 'Unlock Brel'}
                </button>
              </form>
            )}
          </>
        )}
      </div>
  );
}
