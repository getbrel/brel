import { startRegistration } from '@simplewebauthn/browser';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Fingerprint, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  beginPasskeyRegister,
  deletePasskey,
  disableTotp,
  fetchDigestSettings,
  fetchMfaStatus,
  fetchStripeIntegration,
  finishPasskeyRegister,
  regenerateRecoveryCodes,
  revokeOtherSessions,
  saveDigestSettings,
  saveStripeIntegration,
  sendTestDigest,
  updateMfaPolicy,
  type AuthMode,
  type DigestSettingsResponse,
  type MfaStatusResponse,
  type SessionUser,
} from '../api.js';
import { formatCurrency } from '../analytics/insights.js';
import type { AccountTab } from './AccountMenu.js';

interface AccountSheetProps {
  openTab: AccountTab | null;
  onChangeTab: (tab: AccountTab) => void;
  onClose: () => void;
  user: SessionUser;
  authMode: AuthMode;
  onUserUpdated?: (user: SessionUser) => void;
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onOpenWalkthrough: () => void;
  onOpenBilling?: () => void;
  onOpenExtensions: (tab: 'overview' | 'stripe' | 'shopify') => void;
  onOpenAgents: () => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

function formatProviderName(p: string): string {
  const lower = p.toLowerCase();
  if (lower === 'google') return 'Google';
  if (lower === 'github') return 'GitHub';
  if (lower === 'password' || lower === 'email') return 'Email & Password';
  return p.charAt(0).toUpperCase() + p.slice(1);
}

export function AccountSheet({
  openTab,
  onChangeTab,
  onClose,
  user,
  authMode,
  onUserUpdated,
  onRequireStepUp,
  onOpenWalkthrough,
  onOpenBilling,
  onOpenExtensions,
  onOpenAgents,
  onLogout,
  onToast,
}: AccountSheetProps) {
  const [cookieDays, setCookieDays] = useState(90);
  const [cookieDomain, setCookieDomain] = useState('');
  const [saving, setSaving] = useState(false);

  const [mfaStatus, setMfaStatus] = useState<MfaStatusResponse | null>(null);
  const [passkeyLabel, setPasskeyLabel] = useState('New Passkey');
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [secBusy, setSecBusy] = useState<string | null>(null);

  const [digest, setDigest] = useState<DigestSettingsResponse | null>(null);
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [digestEmail, setDigestEmail] = useState(user.email);
  const [digestBusy, setDigestBusy] = useState<'save' | 'test' | null>(null);

  const loadSecurity = useCallback(async () => {
    try {
      const res = await fetchMfaStatus();
      setMfaStatus(res);
    } catch {}
  }, []);

  useEffect(() => {
    if (!openTab) return;
    void loadSecurity();
    fetchStripeIntegration()
      .then((cfg) => {
        setCookieDays(cfg.cookieDays || 90);
        setCookieDomain(cfg.cookieDomain || '');
      })
      .catch(() => {});
    fetchDigestSettings()
      .then((res) => {
        setDigest(res);
        setDigestEnabled(res.enabled);
        setDigestEmail(res.email || user.email);
      })
      .catch(() => {});
  }, [openTab, loadSecurity, user.email]);

  async function handleSaveDigest() {
    setDigestBusy('save');
    try {
      const updated = await saveDigestSettings({ enabled: digestEnabled, email: digestEmail.trim() });
      setDigest(updated);
      setDigestEnabled(updated.enabled);
      setDigestEmail(updated.email);
      onToast(updated.enabled ? 'Weekly Monday summary turned on' : 'Weekly Monday summary turned off');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save weekly summary settings');
    } finally {
      setDigestBusy(null);
    }
  }

  async function handleSendTestDigest() {
    setDigestBusy('test');
    try {
      const res = await sendTestDigest(digestEmail.trim() || undefined);
      onToast(`Sent test summary to ${res.sentTo}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send test summary');
    } finally {
      setDigestBusy(null);
    }
  }

  if (!openTab) return null;

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await saveStripeIntegration({ cookieDays, cookieDomain: cookieDomain.trim() });
      onToast('Saved preferences');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save settings');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddPasskey() {
    setSecBusy('add-pk');
    try {
      const { options } = await beginPasskeyRegister();
      const att = await startRegistration({
        optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]['optionsJSON'],
      });
      await finishPasskeyRegister(att, passkeyLabel.trim() || 'Device Passkey');
      setPasskeyLabel('New Passkey');
      await loadSecurity();
      onToast('Added passkey to your account');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not register passkey');
    } finally {
      setSecBusy(null);
    }
  }

  async function handleRemovePasskey(credId: string) {
    setSecBusy(credId);
    try {
      await deletePasskey(credId);
      await loadSecurity();
      onToast('Removed passkey');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove passkey');
    } finally {
      setSecBusy(null);
    }
  }

  async function handleDisableTotp() {
    setSecBusy('disable-totp');
    try {
      await disableTotp();
      await loadSecurity();
      onToast('Authenticator app removed');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Add a passkey before removing your authenticator app');
    } finally {
      setSecBusy(null);
    }
  }

  async function handleRegenCodes() {
    setSecBusy('regen');
    try {
      const res = await regenerateRecoveryCodes();
      setNewCodes(res.recoveryCodes);
      await loadSecurity();
      onToast('Created 10 new backup codes');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not regenerate codes');
    } finally {
      setSecBusy(null);
    }
  }

  async function handleRevokeOthers() {
    setSecBusy('revoke');
    try {
      await revokeOtherSessions();
      await loadSecurity();
      onToast('Signed out other active sessions');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not revoke sessions');
    } finally {
      setSecBusy(null);
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Account"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div id="account-sheet-modal" className="modal-sheet" style={{ maxWidth: 560 }}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="modal-header">
          <div>
            <div className="eyebrow" style={{ marginBottom: 2 }}>
              Account &amp; preferences
            </div>
            <h2 className="modal-title">Account</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" aria-label="Close modal" onClick={onClose}>
            Done <X size={16} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="segmented" role="tablist" aria-label="Account tabs" style={{ width: '100%' }}>
            {(['profile', 'settings', 'help'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={openTab === t}
                className={`seg-btn ${openTab === t ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => onChangeTab(t)}
              >
                {t === 'profile' ? 'Profile & Security' : t === 'settings' ? 'Preferences' : 'Help'}
              </button>
            ))}
          </div>

          {openTab === 'profile' && (
            <div style={{ display: 'grid', gap: 14 }}>
              <div className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
                <div className="ios-row" style={{ flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Name</span>
                  <strong>{user.name}</strong>
                </div>
                <div className="ios-row" style={{ borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Email</span>
                  <span className="truncate">{user.email}</span>
                </div>
                <div className="ios-row" style={{ borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Workspace</span>
                  <span className="pill-neutral">{user.workspaceSlug}</span>
                </div>
                <div className="ios-row" style={{ borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Security</span>
                  <span className="pill-yes">
                    <ShieldCheck size={12} />
                    {authMode === 'cloudflare-access' ? '2-Step Protection On' : '2-Step Protection On'}
                  </span>
                </div>
                {mfaStatus && mfaStatus.providers.length > 0 && (
                  <div className="ios-row" style={{ borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
                    <span style={{ color: 'var(--ink-secondary)' }}>Sign-in methods</span>
                    <span style={{ fontSize: 13 }}>
                      {mfaStatus.providers.map(formatProviderName).join(', ')}
                    </span>
                  </div>
                )}
              </div>

              {authMode === 'app-auth' && (
                <div className="surface-card" style={{ display: 'grid', gap: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 14.5 }}>Passkeys &amp; 2-Step Sign-In</strong>
                    <span className="pill-neutral">
                      {mfaStatus?.recoveryCodesRemaining ?? 0} backup codes left
                    </span>
                  </div>

                  <div className="toggle-row" style={{ padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 10 }}>
                    <div>
                      <strong style={{ fontSize: 13.5, display: 'block' }}>Always require 2-step sign-in</strong>
                      <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        When off, 2-step only triggers for store keys, domains, Copilot keys, and billing.
                      </span>
                    </div>
                    <button
                      id="account-mfa-policy-toggle"
                      type="button"
                      className={`btn btn-sm ${mfaStatus?.requireMfaAlways ? 'btn-primary' : 'btn-secondary'}`}
                      disabled={secBusy !== null}
                      onClick={async () => {
                        const nextVal = !(mfaStatus?.requireMfaAlways ?? user.requireMfaAlways);
                        setSecBusy('policy');
                        try {
                          const res = await updateMfaPolicy(nextVal);
                          setMfaStatus((prev) => (prev ? { ...prev, requireMfaAlways: res.requireMfaAlways } : prev));
                          onUserUpdated?.({ ...user, requireMfaAlways: res.requireMfaAlways });
                          onToast(res.requireMfaAlways ? 'Always-on 2-step sign-in enabled' : 'Switched to step-up 2-step protection');
                        } catch (err) {
                          if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
                            onRequireStepUp('Complete a 2-step check before enabling always-on protection.');
                          } else {
                            onToast(err instanceof Error ? err.message : 'Could not update 2-step setting');
                          }
                        } finally {
                          setSecBusy(null);
                        }
                      }}
                    >
                      {mfaStatus?.requireMfaAlways ? 'On' : 'Off'}
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      id="account-passkey-label"
                      className="input"
                      style={{ flex: '1 1 180px', minHeight: 36 }}
                      value={passkeyLabel}
                      onChange={(e) => setPasskeyLabel(e.target.value)}
                      placeholder="Passkey label (e.g. MacBook Touch ID)"
                    />
                    <button
                      id="account-add-passkey-btn"
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={secBusy !== null}
                      onClick={() => void handleAddPasskey()}
                    >
                      <Fingerprint size={14} />
                      {secBusy === 'add-pk' ? 'Adding…' : 'Add Passkey'}
                    </button>
                  </div>

                  {(mfaStatus?.passkeys ?? []).length > 0 && (
                    <div style={{ display: 'grid', gap: 6 }}>
                      {mfaStatus!.passkeys.map((pk) => (
                        <div
                          key={pk.credentialId}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            padding: '8px 10px',
                            border: '1px solid var(--line)',
                            borderRadius: 8,
                            fontSize: 13,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <strong className="truncate" style={{ display: 'block' }}>{pk.name}</strong>
                            <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                              {pk.backedUp ? 'Synced passkey' : 'Device passkey'}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-label={`Remove ${pk.name}`}
                            disabled={secBusy !== null}
                            onClick={() => void handleRemovePasskey(pk.credentialId)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {mfaStatus?.totpEnabled && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={secBusy !== null}
                        onClick={() => void handleDisableTotp()}
                      >
                        Remove Authenticator App
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={secBusy !== null}
                      onClick={() => void handleRegenCodes()}
                    >
                      New Backup Codes
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={secBusy !== null || (mfaStatus?.activeSessions.length ?? 0) <= 1}
                      onClick={() => void handleRevokeOthers()}
                    >
                      Sign Out Other Devices ({Math.max(0, (mfaStatus?.activeSessions.length ?? 1) - 1)})
                    </button>
                  </div>

                  {newCodes && (
                    <div
                      style={{
                        border: '1px solid var(--emerald-line)',
                        background: 'var(--emerald-bg)',
                        borderRadius: 10,
                        padding: 12,
                        display: 'grid',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: 12.5 }}>Save these new codes now</strong>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={async () => {
                            await navigator.clipboard.writeText(newCodes.join('\n')).catch(() => {});
                            setCopiedCodes(true);
                            window.setTimeout(() => setCopiedCodes(false), 1500);
                          }}
                        >
                          {copiedCodes ? <Check size={13} /> : <Copy size={13} />} Copy
                        </button>
                      </div>
                      <div data-clarity-mask="true" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4 }}>
                        {newCodes.map((c) => (
                          <code key={c} className="mono" style={{ fontSize: 12, border: 'none', background: 'none', padding: 1 }}>
                            {c}
                          </code>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {onOpenBilling && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onClose();
                      onOpenBilling();
                    }}
                  >
                    Plan &amp; Billing
                  </button>
                )}
                <button
                  id="account-signout-btn"
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    onClose();
                    onLogout();
                  }}
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {openTab === 'settings' && (
            <div style={{ display: 'grid', gap: 14 }}>
            <form onSubmit={handleSaveSettings} className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: 15 }}>Sales Tracking Preferences</strong>
                <span className="pill-yes">Active</span>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="sheet-cookie-days">
                  First-purchase click window (days, default 90 · max 365)
                </label>
                <input
                  id="sheet-cookie-days"
                  className="input mono"
                  type="number"
                  min={1}
                  max={365}
                  value={cookieDays}
                  onChange={(e) => setCookieDays(Number(e.target.value) || 90)}
                />
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Your click and sales history is kept all-time, and repeat orders or renewals stay matched for life.
                </span>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="sheet-cookie-domain">
                  Store website domain (optional)
                </label>
                <input
                  id="sheet-cookie-domain"
                  className="input"
                  value={cookieDomain}
                  onChange={(e) => setCookieDomain(e.target.value)}
                  placeholder="yourstore.com"
                />
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Preferences'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    onClose();
                    onOpenExtensions('overview');
                  }}
                >
                  Open Your Store
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    onClose();
                    onOpenAgents();
                  }}
                >
                  Open AI Assistant
                </button>
              </div>
            </form>

            <section className="surface-card" id="digest-settings-card" style={{ display: 'grid', gap: 12 }}>
              <div className="toggle-row" style={{ alignItems: 'center' }}>
                <div>
                  <strong style={{ fontSize: 15, display: 'block' }}>Monday Morning Digest</strong>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    Short email every Monday with last week&apos;s sales, top winner, and biggest leak.
                  </span>
                </div>
                <button
                  id="digest-toggle-btn"
                  type="button"
                  aria-pressed={digestEnabled}
                  aria-label="Toggle weekly Monday summary email"
                  className={`switch-btn ${digestEnabled ? 'on' : ''}`}
                  onClick={() => setDigestEnabled((v) => !v)}
                >
                  <span className="switch-knob" />
                </button>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="digest-email-input">
                  Send summary to
                </label>
                <input
                  id="digest-email-input"
                  className="input"
                  type="email"
                  value={digestEmail}
                  onChange={(e) => setDigestEmail(e.target.value)}
                  placeholder="you@yourstore.com"
                />
              </div>

              {digest?.preview && (
                <div className="digest-preview-box" id="digest-preview-box">
                  <div className="digest-preview-head">
                    <span className="kpi-label">Preview · {digest.preview.periodLabel}</span>
                    {digest.preview.deltaPct !== null && digest.preview.deltaPct !== 0 && (
                      <span className={`delta ${digest.preview.deltaPct > 0 ? 'delta-good' : 'delta-bad'}`}>
                        {digest.preview.deltaPct > 0 ? '+' : '−'}
                        {Math.abs(digest.preview.deltaPct)}%
                      </span>
                    )}
                  </div>
                  <div className="digest-preview-val mono">
                    {formatCurrency(digest.preview.netCents)}{' '}
                    <span>
                      · {digest.preview.orders} orders · {digest.preview.buyRatePct}% bought
                    </span>
                  </div>
                  {digest.preview.topWinner && (
                    <div className="digest-preview-line">
                      <strong>Top winner:</strong> /{digest.preview.topWinner.slug} ({formatCurrency(digest.preview.topWinner.netCents)})
                    </div>
                  )}
                  {digest.preview.worstLeak && (
                    <div className="digest-preview-line">
                      <strong>Leak to fix:</strong> /{digest.preview.worstLeak.slug} ({digest.preview.worstLeak.clicks} clicks, {formatCurrency(digest.preview.worstLeak.netCents)})
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  id="digest-save-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={digestBusy !== null}
                  onClick={() => void handleSaveDigest()}
                >
                  {digestBusy === 'save' ? 'Saving…' : 'Save digest settings'}
                </button>
                <button
                  id="digest-test-btn"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={digestBusy !== null || !digest?.emailConfigured}
                  title={digest && !digest.emailConfigured ? 'Email delivery is not configured on this server yet' : undefined}
                  onClick={() => void handleSendTestDigest()}
                >
                  {digestBusy === 'test' ? 'Sending…' : 'Send test email'}
                </button>
              </div>
              {digest && !digest.emailConfigured && (
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Your preference is saved; email sending turns on once mail delivery is configured on the server.
                </span>
              )}
            </section>
            </div>
          )}

          {openTab === 'help' && (
            <div style={{ display: 'grid', gap: 12 }}>
              <div className="surface-card-tight">
                <strong style={{ display: 'block', marginBottom: 4, fontSize: 13.5 }}>
                  What if someone clicks on their phone and buys on a laptop later?
                </strong>
                <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  Brel remembers new visitors for 90 days by default (adjustable up to 1 year in Settings) and matches
                  returning customers, renewals, and backup discount codes across Shopify and Stripe for life, so the
                  sale still counts.
                </span>
              </div>
              <div className="surface-card-tight">
                <strong style={{ display: 'block', marginBottom: 4, fontSize: 13.5 }}>
                  Does Brel subtract taxes and refunds?
                </strong>
                <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  Yes. Both Shopify and Stripe sales automatically leave out sales tax and adjust for refunds.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onClose();
                  onOpenWalkthrough();
                }}
              >
                Open Quick Setup Guide
              </button>
              <div className="surface-card-tight" style={{ display: 'grid', gap: 8 }}>
                <strong style={{ fontSize: 13.5 }}>Support &amp; Legal</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 13 }}>
                  <a href="mailto:support@getbrel.com" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                    support@getbrel.com
                  </a>
                  <a href="/terms" target="_blank" rel="noreferrer" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                    Terms of Service
                  </a>
                  <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                    Privacy Policy
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
