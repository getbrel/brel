import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Send } from 'lucide-react';
import {
  fetchAdFeedbackConfig,
  fetchSurveyConfig,
  fetchSurveySummary,
  saveAdFeedbackConfig,
  saveSurveyConfig,
  testAdFeedback,
  type AdFeedbackConfig,
  type SurveyConfig,
  type SurveySummaryResponse,
} from '../api.js';

interface AdSyncViewProps {
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onToast: (msg: string) => void;
}

export function AdSyncView({ onRequireStepUp, onToast }: AdSyncViewProps) {
  const [cfg, setCfg] = useState<AdFeedbackConfig | null>(null);
  const [survey, setSurvey] = useState<SurveyConfig | null>(null);
  const [surveySummary, setSurveySummary] = useState<SurveySummaryResponse | null>(null);

  const [metaEnabled, setMetaEnabled] = useState(false);
  const [metaPixelId, setMetaPixelId] = useState('');
  const [metaToken, setMetaToken] = useState('');
  const [metaIncludeEmail, setMetaIncludeEmail] = useState(false);

  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleCustomerId, setGoogleCustomerId] = useState('');
  const [googleActionId, setGoogleActionId] = useState('');
  const [googleDevToken, setGoogleDevToken] = useState('');
  const [googleAccessToken, setGoogleAccessToken] = useState('');

  const [surveyEnabled, setSurveyEnabled] = useState(true);
  const [surveyQuestion, setSurveyQuestion] = useState('How did you hear about us?');
  const [surveyChoicesText, setSurveyChoicesText] = useState(
    'TikTok / Creator\nInstagram\nGoogle Search\nChatGPT / AI\nFriend or Word of Mouth\nEmail Newsletter',
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const [adRes, srvRes, sumRes] = await Promise.all([
      fetchAdFeedbackConfig().catch(() => null),
      fetchSurveyConfig().catch(() => null),
      fetchSurveySummary().catch(() => null),
    ]);
    if (adRes) {
      setCfg(adRes);
      setMetaEnabled(adRes.metaEnabled);
      setMetaPixelId(adRes.metaPixelId);
      setMetaIncludeEmail(adRes.metaIncludeHashedEmail);
      setGoogleEnabled(adRes.googleEnabled);
      setGoogleCustomerId(adRes.googleCustomerId);
      setGoogleActionId(adRes.googleConversionActionId);
    }
    if (srvRes) {
      setSurvey(srvRes);
      setSurveyEnabled(srvRes.enabled);
      setSurveyQuestion(srvRes.question);
      setSurveyChoicesText(srvRes.choices.join('\n'));
    }
    if (sumRes) setSurveySummary(sumRes);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSaveAds(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    const payload: Record<string, unknown> = {
      metaEnabled,
      metaPixelId: metaPixelId.trim(),
      metaIncludeHashedEmail: metaIncludeEmail,
      googleEnabled,
      googleCustomerId: googleCustomerId.trim(),
      googleConversionActionId: googleActionId.trim(),
    };
    if (metaToken.trim()) payload.metaAccessToken = metaToken.trim();
    if (googleDevToken.trim()) payload.googleDeveloperToken = googleDevToken.trim();
    if (googleAccessToken.trim()) payload.googleAccessToken = googleAccessToken.trim();

    try {
      const updated = await saveAdFeedbackConfig(payload);
      setCfg(updated);
      setMetaToken('');
      setGoogleDevToken('');
      setGoogleAccessToken('');
      onToast('Saved ad sync settings.');
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it is you before saving ad tokens.', () => handleSaveAds(e));
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not save ad sync settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTest(platform: 'meta' | 'google') {
    setTesting(platform);
    try {
      const res = await testAdFeedback(platform);
      await load();
      onToast(
        res.ok
          ? `${platform === 'meta' ? 'Meta' : 'Google'} test purchase sent.`
          : res.result.errorMessage || 'Test event skipped or rejected.',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setTesting(null);
    }
  }

  async function handleSaveSurvey(e: FormEvent) {
    e.preventDefault();
    const choices = surveyChoicesText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const saved = await saveSurveyConfig({
        enabled: surveyEnabled,
        question: surveyQuestion.trim() || 'How did you hear about us?',
        choices: choices.length > 0 ? choices : ['Instagram', 'Google Search', 'Creator', 'ChatGPT / AI'],
      });
      setSurvey(saved);
      onToast('Saved post-purchase survey settings.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save survey settings.');
    }
  }

  const surveySnippet = survey
    ? `<script>fetch("${survey.endpointUrl}",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({answer:"TikTok / Creator"})});</script>`
    : '';

  return (
    <div id="ad-sync-view" style={{ display: 'grid', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">Better ad targeting</div>
          <h1 className="page-title">Ad Sync &amp; Survey</h1>
          <p className="page-subtitle">
            Send verified net purchases (after tax and refunds) back to Meta and Google, and ask buyers where they heard about you.
          </p>
        </div>
      </div>

      <form onSubmit={handleSaveAds} className="split-2" style={{ alignItems: 'start' }}>
        <div className="surface-card" style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div>
              <strong style={{ fontSize: 15, display: 'block' }}>Meta Ad Sync</strong>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {cfg?.sentMeta30d ?? 0} verified purchase(s) sent in 30 days
              </span>
            </div>
            <button
              id="meta-sync-toggle"
              type="button"
              aria-pressed={metaEnabled}
              aria-label="Enable Meta Ad Sync"
              className={`switch-btn ${metaEnabled ? 'on' : ''}`}
              onClick={() => setMetaEnabled((v) => !v)}
            >
              <span className="switch-knob" />
            </button>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="meta-pixel-id">Meta Pixel / Dataset ID</label>
            <input
              id="meta-pixel-id"
              className="input mono"
              value={metaPixelId}
              onChange={(e) => setMetaPixelId(e.target.value)}
              placeholder="123456789012345"
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="meta-token">
              Meta Access Token {cfg?.metaAccessTokenConfigured ? `(${cfg.metaAccessTokenPrefix})` : ''}
            </label>
            <input
              id="meta-token"
              className="input mono"
              type="password"
              value={metaToken}
              onChange={(e) => setMetaToken(e.target.value)}
              placeholder={cfg?.metaAccessTokenConfigured ? 'Leave blank to keep saved token' : 'Paste Meta token'}
            />
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            <input
              type="checkbox"
              checked={metaIncludeEmail}
              onChange={(e) => setMetaIncludeEmail(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>
              Allow hashed email matching (off by default). Brel stores tokens encrypted and sends no customer email unless you turn this on.
            </span>
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button id="ad-sync-save-btn" type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={testing !== null}
              onClick={() => void handleTest('meta')}
            >
              <Send size={13} /> {testing === 'meta' ? 'Sending...' : 'Send Test Event'}
            </button>
          </div>
        </div>

        <div className="surface-card" style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div>
              <strong style={{ fontSize: 15, display: 'block' }}>Google Ad Sync</strong>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {cfg?.sentGoogle30d ?? 0} verified purchase(s) sent in 30 days
              </span>
            </div>
            <button
              id="google-sync-toggle"
              type="button"
              aria-pressed={googleEnabled}
              aria-label="Enable Google Ad Sync"
              className={`switch-btn ${googleEnabled ? 'on' : ''}`}
              onClick={() => setGoogleEnabled((v) => !v)}
            >
              <span className="switch-knob" />
            </button>
          </div>
          <div className="form-2col">
            <div className="field-group">
              <label className="field-label" htmlFor="google-customer-id">Google Ads Customer ID</label>
              <input
                id="google-customer-id"
                className="input mono"
                value={googleCustomerId}
                onChange={(e) => setGoogleCustomerId(e.target.value)}
                placeholder="123-456-7890"
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="google-action-id">Conversion Action ID</label>
              <input
                id="google-action-id"
                className="input mono"
                value={googleActionId}
                onChange={(e) => setGoogleActionId(e.target.value)}
                placeholder="987654321"
              />
            </div>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="google-dev-token">
              Developer Token {cfg?.googleDeveloperTokenConfigured ? `(${cfg.googleDeveloperTokenPrefix})` : ''}
            </label>
            <input
              id="google-dev-token"
              className="input mono"
              type="password"
              value={googleDevToken}
              onChange={(e) => setGoogleDevToken(e.target.value)}
              placeholder={cfg?.googleDeveloperTokenConfigured ? 'Saved (encrypted)' : 'Paste developer token'}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="google-access-token">
              Access Token {cfg?.googleAccessTokenConfigured ? `(${cfg.googleAccessTokenPrefix})` : ''}
            </label>
            <input
              id="google-access-token"
              className="input mono"
              type="password"
              value={googleAccessToken}
              onChange={(e) => setGoogleAccessToken(e.target.value)}
              placeholder={cfg?.googleAccessTokenConfigured ? 'Saved (encrypted)' : 'Paste access token'}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={testing !== null}
              onClick={() => void handleTest('google')}
            >
              <Send size={13} /> {testing === 'google' ? 'Sending...' : 'Send Test Event'}
            </button>
          </div>
        </div>
      </form>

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

      <form onSubmit={handleSaveSurvey} className="surface-card" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div>
            <strong style={{ fontSize: 15, display: 'block' }}>Post-Purchase Survey</strong>
            <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              {surveySummary ? `${surveySummary.totalResponses} responses collected` : 'Ask buyers where they found you on the thank-you page.'}
            </span>
          </div>
          <button
            type="button"
            aria-pressed={surveyEnabled}
            aria-label="Enable post-purchase survey"
            className={`switch-btn ${surveyEnabled ? 'on' : ''}`}
            onClick={() => setSurveyEnabled((v) => !v)}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="survey-question-input">Question</label>
          <input
            id="survey-question-input"
            className="input"
            value={surveyQuestion}
            onChange={(e) => setSurveyQuestion(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="survey-choices-input">Choices (one per line)</label>
          <textarea
            id="survey-choices-input"
            className="input"
            rows={4}
            value={surveyChoicesText}
            onChange={(e) => setSurveyChoicesText(e.target.value)}
          />
        </div>
        {survey && (
          <div className="sandbox-preview" style={{ gap: 10 }}>
            <code className="mono" style={{ border: 'none', background: 'none', padding: 0, fontSize: 11.5, wordBreak: 'break-all', flex: 1 }}>
              {surveySnippet}
            </code>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                void navigator.clipboard.writeText(surveySnippet);
                setCopied(true);
                onToast('Copied survey snippet.');
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />} Copy
            </button>
          </div>
        )}
        <button id="survey-save-btn" type="submit" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }}>
          Save Survey
        </button>
      </form>
    </div>
  );
}
