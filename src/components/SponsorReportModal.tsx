import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { fetchLinkReport, saveLinkReport, type PublicReportConfig, type ShortLinkRecord } from '../api.js';

interface SponsorReportModalProps {
  open: boolean;
  link: ShortLinkRecord | null;
  defaultBrandName?: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function SponsorReportModal({
  open,
  link,
  defaultBrandName = '',
  onClose,
  onToast,
}: SponsorReportModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<PublicReportConfig | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [brandName, setBrandName] = useState('');
  const [campaignTitle, setCampaignTitle] = useState('');
  const [showClicks, setShowClicks] = useState(true);
  const [showSales, setShowSales] = useState(false);
  const [showOrders, setShowOrders] = useState(true);
  const [usePasscode, setUsePasscode] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !link) return;
    setLoading(true);
    setPasscode('');
    fetchLinkReport(link.id)
      .then((rep) => {
        setReport(rep);
        if (rep) {
          setEnabled(rep.enabled);
          setBrandName(rep.brandName || defaultBrandName);
          setCampaignTitle(rep.campaignTitle || link.title || link.key);
          setShowClicks(rep.showClicks);
          setShowSales(rep.showSales);
          setShowOrders(rep.showOrders);
          setUsePasscode(rep.hasPasscode);
        } else {
          setEnabled(true);
          setBrandName(defaultBrandName);
          setCampaignTitle(link.title || link.key);
          setShowClicks(true);
          setShowSales(false);
          setShowOrders(true);
          setUsePasscode(false);
        }
      })
      .catch(() => onToast('Could not load report settings'))
      .finally(() => setLoading(false));
  }, [open, link, defaultBrandName, onToast]);

  if (!open || !link) return null;

  const shareUrl = report ? `${window.location.origin}/s/${report.token}` : '';

  async function handleSave() {
    if (!link) return;
    setSaving(true);
    try {
      const saved = await saveLinkReport(link.id, {
        enabled,
        brandName: brandName.trim(),
        campaignTitle: campaignTitle.trim(),
        showClicks,
        showSales,
        showOrders,
        ...(usePasscode ? (passcode.trim() ? { passcode: passcode.trim() } : {}) : { clearPasscode: true }),
      });
      setReport(saved);
      setPasscode('');
      onToast('Saved sponsor report settings');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save report settings');
    } finally {
      setSaving(false);
    }
  }

  async function handleCopy() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onToast('Copied shareable report link');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onToast('Could not copy');
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Share sponsor report"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet" style={{ maxWidth: 540 }}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="modal-header">
          <div>
            <div className="eyebrow" style={{ marginBottom: 2 }}>Shareable Report · {link.key}</div>
            <h2 className="modal-title">Send live stats to a sponsor</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          {loading ? (
            <div style={{ color: 'var(--ink-muted)', fontSize: 13.5 }}>Loading settings…</div>
          ) : (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div className="toggle-row">
                <div>
                  <strong style={{ fontSize: 14, display: 'block' }}>Live report link</strong>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    No login needed for the brand. Only stats for this one link are ever shown.
                  </span>
                </div>
                <button
                  id="sponsor-toggle-enabled"
                  type="button"
                  aria-pressed={enabled}
                  aria-label="Toggle live report link"
                  className={`switch-btn ${enabled ? 'on' : ''}`}
                  onClick={() => setEnabled((v) => !v)}
                >
                  <span className="switch-knob" />
                </button>
              </div>

              {shareUrl && (
                <div className="sandbox-preview">
                  <code className="mono truncate" style={{ border: 'none', background: 'none', padding: 0, flex: 1 }}>
                    {shareUrl}
                  </code>
                  <button
                    id="sponsor-copy-url-btn"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleCopy()}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />} Copy
                  </button>
                </div>
              )}

              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="sponsor-brand-input">Your brand name</label>
                  <input
                    id="sponsor-brand-input"
                    className="input"
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    placeholder="Vance Coffee Co."
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="sponsor-campaign-input">Campaign title</label>
                  <input
                    id="sponsor-campaign-input"
                    className="input"
                    value={campaignTitle}
                    onChange={(e) => setCampaignTitle(e.target.value)}
                    placeholder="YouTube Review"
                  />
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                <div className="field-label" style={{ marginBottom: 6 }}>What can the sponsor see?</div>
                <div className="toggle-row">
                  <strong style={{ fontSize: 13.5 }}>Clicks &amp; top countries</strong>
                  <button
                    id="sponsor-toggle-clicks"
                    type="button"
                    aria-pressed={showClicks}
                    aria-label="Show clicks and countries"
                    className={`switch-btn ${showClicks ? 'on' : ''}`}
                    onClick={() => setShowClicks((v) => !v)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
                <div className="toggle-row">
                  <div>
                    <strong style={{ fontSize: 13.5, display: 'block' }}>Total sales ($)</strong>
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>After tax &amp; refunds. Never shows buyer names.</span>
                  </div>
                  <button
                    id="sponsor-toggle-sales"
                    type="button"
                    aria-pressed={showSales}
                    aria-label="Show total sales"
                    className={`switch-btn ${showSales ? 'on' : ''}`}
                    onClick={() => setShowSales((v) => !v)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
                <div className="toggle-row">
                  <strong style={{ fontSize: 13.5 }}>Orders &amp; conversion rate</strong>
                  <button
                    id="sponsor-toggle-orders"
                    type="button"
                    aria-pressed={showOrders}
                    aria-label="Show orders and conversion rate"
                    className={`switch-btn ${showOrders ? 'on' : ''}`}
                    onClick={() => setShowOrders((v) => !v)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
                <div className="toggle-row">
                  <div>
                    <strong style={{ fontSize: 13.5, display: 'block' }}>Require passcode</strong>
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Extra privacy for client campaigns.</span>
                  </div>
                  <button
                    id="sponsor-toggle-passcode"
                    type="button"
                    aria-pressed={usePasscode}
                    aria-label="Require passcode"
                    className={`switch-btn ${usePasscode ? 'on' : ''}`}
                    onClick={() => setUsePasscode((v) => !v)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
                {usePasscode && (
                  <div className="field-group" style={{ marginTop: 8 }}>
                    <label className="field-label" htmlFor="sponsor-passcode-input">
                      Passcode {report?.hasPasscode ? '(leave blank to keep current)' : ''}
                    </label>
                    <input
                      id="sponsor-passcode-input"
                      className="input mono"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="e.g. LAUNCH26"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="sheet-footer">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {shareUrl && (
              <a
                id="sponsor-open-link"
                className="btn btn-secondary btn-sm"
                href={shareUrl}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                Open Sponsor View <ExternalLink size={13} />
              </a>
            )}
            <button
              id="sponsor-save-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={saving || loading}
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
