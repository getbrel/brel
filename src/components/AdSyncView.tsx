import { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, Send, Unlink } from 'lucide-react';
import {
  disconnectGoogleAds,
  disconnectMetaAds,
  fetchAdFeedbackConfig,
  saveAdFeedbackConfig,
  testAdFeedback,
  type AdFeedbackConfig,
} from '../api.js';

interface AdSyncViewProps {
  plan?: 'free' | 'pro' | 'studio';
  mfaVerified?: boolean;
  onOpenBilling?: () => void;
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onToast: (msg: string) => void;
}

export function AdSyncView({ plan, mfaVerified = true, onOpenBilling, onRequireStepUp, onToast }: AdSyncViewProps) {
  const [cfg, setCfg] = useState<AdFeedbackConfig | null>(null);

  const [metaEnabled, setMetaEnabled] = useState(false);
  const [metaPixelId, setMetaPixelId] = useState('');
  const [metaToken, setMetaToken] = useState('');
  const [metaIncludeEmail, setMetaIncludeEmail] = useState(false);

  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleCustomerId, setGoogleCustomerId] = useState('');
  const [googleConvName, setGoogleConvName] = useState('Brel Purchase');

  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const adRes = await fetchAdFeedbackConfig().catch(() => null);
    if (adRes) {
      setCfg(adRes);
      setMetaEnabled(adRes.metaEnabled);
      setMetaPixelId(adRes.metaPixelId);
      setMetaIncludeEmail(adRes.metaIncludeHashedEmail);
      setGoogleEnabled(adRes.googleEnabled);
      setGoogleCustomerId(adRes.googleCustomerId);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startOAuth(url: string, label: string) {
    if (!mfaVerified && onRequireStepUp) {
      onRequireStepUp(`Confirm it is you before connecting ${label}.`, () => {
        window.location.assign(url);
      });
      return;
    }
    window.location.assign(url);
  }

  async function handleSaveMeta(payload: Record<string, unknown>, okMsg: string) {
    setBusy('meta');
    try {
      const updated = await saveAdFeedbackConfig(payload);
      setCfg(updated);
      setMetaEnabled(updated.metaEnabled);
      setMetaPixelId(updated.metaPixelId);
      setMetaToken('');
      onToast(okMsg);
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it is you before updating Meta Ads.', () => handleSaveMeta(payload, okMsg));
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not save Meta settings.');
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnectMeta() {
    setBusy('meta-disc');
    try {
      const updated = await disconnectMetaAds();
      if (updated) {
        setCfg(updated);
        setMetaEnabled(false);
        setMetaPixelId('');
      }
      onToast('Meta Ads disconnected.');
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it is you before disconnecting Meta Ads.', () => handleDisconnectMeta());
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not disconnect Meta Ads.');
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnectGoogle() {
    setBusy('google-disc');
    try {
      const updated = await disconnectGoogleAds();
      if (updated) {
        setCfg(updated);
        setGoogleEnabled(false);
      }
      onToast('Google Ads disconnected.');
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it is you before disconnecting Google Ads.', () => handleDisconnectGoogle());
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not disconnect Google Ads.');
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveGoogle(payload: Record<string, unknown>, okMsg: string) {
    setBusy('google');
    try {
      const updated = await saveAdFeedbackConfig(payload);
      setCfg(updated);
      setGoogleEnabled(updated.googleEnabled);
      setGoogleCustomerId(updated.googleCustomerId);
      onToast(okMsg);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save Google Ads settings.');
    } finally {
      setBusy(null);
    }
  }

  async function handleTest(platform: 'meta' | 'google') {
    setBusy(`test-${platform}`);
    try {
      const res = await testAdFeedback(platform);
      await load();
      onToast(
        res.ok
          ? `${platform === 'meta' ? 'Meta' : 'Google'} test purchase sent.`
          : res.result.errorMessage || 'Connect first before sending a test.',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setBusy(null);
    }
  }

  const studioLocked = Boolean(plan && plan !== 'studio');

  return (
    <div id="ad-sync-view" style={{ display: 'grid', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">Ad platforms</div>
          <h1 className="page-title">Ad Sync</h1>
          <p className="page-subtitle">
            Connect Meta and Google so ads learn from kept Stripe orders after tax and refunds.
          </p>
        </div>
      </div>

      {studioLocked && (
        <div
          id="ad-sync-studio-banner"
          className="surface-card"
          style={{
            borderColor: 'var(--emerald-line)',
            background: 'var(--emerald-bg)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'grid', gap: 3 }}>
            <strong style={{ fontSize: 14.5, color: 'var(--ink)' }}>
              Included in Brel Studio ($65/mo billed yearly)
            </strong>
            <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              Server-side Meta Conversions API sync and refund-adjusted Google Ads offline conversion CSV exports are part of Studio.
            </span>
          </div>
          {onOpenBilling && (
            <button
              id="ad-sync-upgrade-btn"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onOpenBilling}
            >
              Upgrade to Studio
            </button>
          )}
        </div>
      )}

      <div className="split-2" style={{ alignItems: 'start' }}>
        {/* Meta Ads Card */}
        <div className="surface-card" id="meta-sync-card" style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15.5 }}>Meta Ads</strong>
                <span className={cfg?.metaConnected ? 'pill-yes' : 'pill-neutral'}>
                  {cfg?.metaConnected ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                {cfg?.metaConnected
                  ? `${cfg.metaAccountName || 'Meta'} · ${cfg.sentMeta30d} sent in 30 days`
                  : 'Sends net sales (after tax and refunds) straight to your Meta Pixel.'}
              </span>
            </div>
            {cfg?.metaConnected && (
              <button
                id="meta-sync-toggle"
                type="button"
                aria-pressed={metaEnabled}
                aria-label="Enable Meta Ad Sync"
                className={`switch-btn ${metaEnabled ? 'on' : ''}`}
                onClick={() => {
                  const next = !metaEnabled;
                  setMetaEnabled(next);
                  void handleSaveMeta({ metaEnabled: next }, next ? 'Meta sync turned on.' : 'Meta sync paused.');
                }}
              >
                <span className="switch-knob" />
              </button>
            )}
          </div>

          {cfg?.metaConnected ? (
            <div style={{ display: 'grid', gap: 12 }}>
              {cfg.metaPixels.length > 0 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="meta-pixel-select">Pixel / Dataset</label>
                  <select
                    id="meta-pixel-select"
                    className="select"
                    value={metaPixelId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMetaPixelId(val);
                      void handleSaveMeta({ metaPixelId: val, metaEnabled: true }, 'Selected Meta Dataset.');
                    }}
                  >
                    {cfg.metaPixels.map((px) => (
                      <option key={px.id} value={px.id}>
                        {px.name} ({px.id})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                <input
                  type="checkbox"
                  checked={metaIncludeEmail}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setMetaIncludeEmail(next);
                    void handleSaveMeta({ metaIncludeHashedEmail: next }, 'Saved privacy choice.');
                  }}
                  style={{ marginTop: 2 }}
                />
                <span>Allow hashed email matching (off by default).</span>
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy !== null}
                  onClick={() => void handleTest('meta')}
                >
                  <Send size={13} /> {busy === 'test-meta' ? 'Sending...' : 'Send Test Event'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy !== null}
                  onClick={() => void handleDisconnectMeta()}
                >
                  <Unlink size={13} /> Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <button
                id="meta-oauth-connect-btn"
                type="button"
                className="btn btn-primary btn-sm"
                style={{ justifySelf: 'start' }}
                disabled={!cfg?.metaOAuthConfigured}
                onClick={() => startOAuth('/api/integrations/meta/oauth/start', 'Meta Ads')}
              >
                <ExternalLink size={14} /> Connect Meta Ads
              </button>
              {!cfg?.metaOAuthConfigured && (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  One-click Meta login is not enabled yet. You can still connect below with your Dataset ID and token.
                </p>
              )}
              <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                  Manual fallback (Dataset ID &amp; token)
                </summary>
                <form
                  style={{ display: 'grid', gap: 10, marginTop: 10 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveMeta(
                      {
                        metaEnabled: true,
                        metaPixelId: metaPixelId.trim(),
                        metaAccessToken: metaToken.trim(),
                        metaIncludeHashedEmail: metaIncludeEmail,
                      },
                      'Meta Ads connected.',
                    );
                  }}
                >
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    In Meta Events Manager, go to Settings, copy Dataset ID, then click Generate access token under Conversions API.
                  </span>
                  <input
                    id="meta-pixel-id"
                    className="input mono"
                    value={metaPixelId}
                    onChange={(e) => setMetaPixelId(e.target.value)}
                    placeholder="Dataset ID (numbers only)"
                    required
                  />
                  <input
                    id="meta-token"
                    className="input mono"
                    type="password"
                    value={metaToken}
                    onChange={(e) => setMetaToken(e.target.value)}
                    placeholder="Paste access token"
                    required
                  />
                  <button type="submit" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} disabled={busy !== null}>
                    Save Meta Connection
                  </button>
                </form>
              </details>
            </div>
          )}
        </div>

        {/* Google Ads Card (1-click sign-in + 1-click CSV, zero developer tokens) */}
        <div className="surface-card" id="google-sync-card" style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15.5 }}>Google Ads</strong>
                <span className={cfg?.googleConnected ? 'pill-yes' : 'pill-neutral'}>
                  {cfg?.googleConnected ? 'Connected' : 'Ready via CSV'}
                </span>
              </div>
              <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                {cfg?.googleConnected
                  ? `${cfg.googleAccountName || 'Google Ads'} · ${cfg.sentGoogle30d} sent in 30 days`
                  : 'Sign in once with Google, or download a ready upload file anytime.'}
              </span>
            </div>
            {cfg?.googleConnected && cfg.googleHasDeveloperToken && (
              <button
                id="google-sync-toggle"
                type="button"
                aria-pressed={googleEnabled}
                aria-label="Enable Google Ad Sync"
                className={`switch-btn ${googleEnabled ? 'on' : ''}`}
                onClick={() => {
                  const next = !googleEnabled;
                  setGoogleEnabled(next);
                  void handleSaveGoogle({ googleEnabled: next }, next ? 'Google Ads sync turned on.' : 'Google Ads sync paused.');
                }}
              >
                <span className="switch-knob" />
              </button>
            )}
          </div>

          {cfg?.googleConnected ? (
            <div style={{ display: 'grid', gap: 12 }}>
              {cfg.googleAccounts.length > 0 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="google-account-select">Google Ads account</label>
                  <select
                    id="google-account-select"
                    className="select"
                    value={googleCustomerId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGoogleCustomerId(val);
                      void handleSaveGoogle({ googleCustomerId: val }, 'Selected Google Ads account.');
                    }}
                  >
                    {cfg.googleAccounts.map((a) => (
                      <option key={a.customerId} value={a.customerId}>
                        {a.name} ({a.customerId})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!cfg.googleHasDeveloperToken && (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  Google account linked. Direct auto-upload turns on once Google Ads API access is active. Use the CSV download below anytime.
                </p>
              )}
              <div className="field-group">
                <label className="field-label" htmlFor="google-conv-name">Conversion action name for CSV upload</label>
                <input
                  id="google-conv-name"
                  className="input"
                  value={googleConvName}
                  onChange={(e) => setGoogleConvName(e.target.value)}
                  placeholder="Brel Purchase"
                />
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <a
                  id="google-ads-csv-btn"
                  href={`/api/integrations/google-ads/conversions.csv?name=${encodeURIComponent(googleConvName.trim() || 'Brel Purchase')}`}
                  className="btn btn-secondary btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={14} /> Download Google Ads CSV ({cfg.googleExportableGclidCount})
                </a>
                {cfg.googleHasDeveloperToken && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void handleTest('google')}
                  >
                    <Send size={13} /> {busy === 'test-google' ? 'Sending...' : 'Send Test Event'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy !== null}
                  onClick={() => void handleDisconnectGoogle()}
                >
                  <Unlink size={13} /> Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  id="google-ads-oauth-connect-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!cfg?.googleOAuthConfigured}
                  onClick={() => startOAuth('/api/integrations/google-ads/oauth/start', 'Google Ads')}
                >
                  <ExternalLink size={14} /> Connect Google Ads
                </button>
                <a
                  id="google-ads-csv-btn"
                  href={`/api/integrations/google-ads/conversions.csv?name=${encodeURIComponent(googleConvName.trim() || 'Brel Purchase')}`}
                  className="btn btn-secondary btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={14} /> Download CSV ({cfg?.googleExportableGclidCount ?? 0} orders)
                </a>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="google-conv-name">Conversion action name for CSV upload</label>
                <input
                  id="google-conv-name"
                  className="input"
                  value={googleConvName}
                  onChange={(e) => setGoogleConvName(e.target.value)}
                  placeholder="Brel Purchase"
                />
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                No tokens needed. Upload the CSV straight into Google Ads under Goals, Conversions, Uploads.
              </p>
            </div>
          )}
        </div>
      </div>

      {(cfg?.recentLogs ?? []).length > 0 && (
        <div className="surface-card v2-table-card">
          <strong style={{ fontSize: 14, display: 'block', marginBottom: 10 }}>Recent Ad Sync Log</strong>
          <table className="v2-ledger-table">
            <thead>
              <tr>
                <th>Platform</th>
                <th>Event</th>
                <th className="num">Value</th>
                <th>Status</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {cfg!.recentLogs.slice(0, 8).map((log) => (
                <tr key={log.id}>
                  <td>{log.platform === 'meta' ? 'Meta' : 'Google'}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{log.eventId}</td>
                  <td className="num mono">${(log.valueCents / 100).toFixed(2)}</td>
                  <td>
                    <span className={log.status === 'sent' ? 'pill-yes' : log.status === 'failed' ? 'pill-amber' : 'pill-neutral'}>
                      {log.status}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{log.createdAt.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="v2-mobile-cards">
            {cfg!.recentLogs.slice(0, 8).map((log) => (
              <div key={log.id} className="v2-mobile-card" style={{ cursor: 'default' }}>
                <div className="v2-mobile-card-top">
                  <strong>{log.platform === 'meta' ? 'Meta' : 'Google'}</strong>
                  <span className={log.status === 'sent' ? 'pill-yes' : log.status === 'failed' ? 'pill-amber' : 'pill-neutral'}>
                    {log.status}
                  </span>
                </div>
                <div className="v2-mobile-metrics mono">
                  <div><span>Value</span>${(log.valueCents / 100).toFixed(2)}</div>
                  <div><span>Date</span>{log.createdAt.slice(0, 10)}</div>
                  <div><span>HTTP</span>{log.httpStatus || 'N/A'}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
