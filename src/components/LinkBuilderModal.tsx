import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Copy, Share2, X } from 'lucide-react';
import { renderSVG } from 'uqr';
import {
  createLink,
  fetchMetatags,
  formatShortLinkDisplay,
  updateLink,
  type FolderRecord,
  type LinkInputPayload,
  type QrStyleConfig,
  type ShortLinkRecord,
  type TagRecord,
  type UtmTemplateRecord,
} from '../api.js';
import { formatCentsInput, parseDollarsToCents } from '../analytics/phase3.js';
import { DEFAULT_QR_STYLE, QrStudioPanel } from './QrStudioPanel.js';

interface LinkBuilderModalProps {
  open: boolean;
  editingLink: ShortLinkRecord | null;
  tags: TagRecord[];
  folders: FolderRecord[];
  utmTemplates: UtmTemplateRecord[];
  defaultDomain?: string | null;
  shortHost?: string;
  displayShortHost?: string;
  onClose: () => void;
  onOpenBilling?: () => void;
  onSaved: (link: ShortLinkRecord, isNew: boolean) => void;
  onToast: (msg: string) => void;
}

type EmbedMode = 'url' | 'html' | 'qr' | 'phone';

function randomSlug(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  const arr = new Uint8Array(7);
  crypto.getRandomValues(arr);
  for (const b of arr) out += chars[b % chars.length];
  return out;
}

export function LinkBuilderModal({
  open,
  editingLink,
  tags,
  folders,
  utmTemplates,
  defaultDomain,
  shortHost = '',
  displayShortHost = 'brel.cc',
  onClose,
  onOpenBilling,
  onSaved,
  onToast,
}: LinkBuilderModalProps) {
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState('');
  const [comments, setComments] = useState('');
  const [folderId, setFolderId] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [promoCode, setPromoCode] = useState('');
  const [costDollars, setCostDollars] = useState('');
  const [trackConversion, setTrackConversion] = useState(true);

  const [utmSource, setUtmSource] = useState('');
  const [utmMedium, setUtmMedium] = useState('');
  const [utmCampaign, setUtmCampaign] = useState('');
  const [ios, setIos] = useState('');
  const [android, setAndroid] = useState('');
  const [geoCountry, setGeoCountry] = useState('US');
  const [geoUrl, setGeoUrl] = useState('');
  const [geoRules, setGeoRules] = useState<Record<string, string>>({});
  const [password, setPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [splitUrlB, setSplitUrlB] = useState('');
  const [qrStyle, setQrStyle] = useState<QrStyleConfig>(DEFAULT_QR_STYLE);

  const [embedMode, setEmbedMode] = useState<EmbedMode>('url');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setEmbedMode('url');
    if (editingLink) {
      setUrl(editingLink.url);
      setKey(editingLink.key);
      setTitle(editingLink.title ?? '');
      setDescription(editingLink.description ?? '');
      setImage(editingLink.image ?? '');
      setComments(editingLink.comments ?? '');
      setFolderId(editingLink.folderId ?? '');
      setSelectedTags(editingLink.tagIds ?? []);
      setPromoCode(editingLink.promoCode ?? '');
      setCostDollars(formatCentsInput(editingLink.costCents));
      setTrackConversion(editingLink.trackConversion);
      setUtmSource(editingLink.utmSource ?? '');
      setUtmMedium(editingLink.utmMedium ?? '');
      setUtmCampaign(editingLink.utmCampaign ?? '');
      setIos(editingLink.ios ?? '');
      setAndroid(editingLink.android ?? '');
      setGeoRules(editingLink.geo ?? {});
      setPassword('');
      setExpiresAt(editingLink.expiresAt ?? '');
      setSplitUrlB(editingLink.testVariants[1]?.url ?? '');
      setQrStyle(editingLink.qrStyle ?? DEFAULT_QR_STYLE);
    } else {
      setUrl('');
      setKey('');
      setTitle('');
      setDescription('');
      setImage('');
      setComments('');
      setFolderId('');
      setSelectedTags([]);
      setPromoCode('');
      setCostDollars('');
      setTrackConversion(true);
      setUtmSource('');
      setUtmMedium('');
      setUtmCampaign('');
      setIos('');
      setAndroid('');
      setGeoRules({});
      setPassword('');
      setExpiresAt('');
      setSplitUrlB('');
      setQrStyle(DEFAULT_QR_STYLE);
    }
  }, [open, editingLink]);

  const effectiveSlug =
    key
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '') || 'your-link';
  const shortInfo = formatShortLinkDisplay(effectiveSlug, defaultDomain, shortHost, displayShortHost);
  const activeHost = shortInfo.hostLabel;
  const displayLink = shortInfo.displayText;
  const shortUrl = shortInfo.copyUrl;
  const utmQuery = utmSource ? `?utm_source=${encodeURIComponent(utmSource)}` : '';
  const qrUrl = shortInfo.qrUrl;
  const qrSvg = useMemo(
    () => renderSVG(qrUrl, { pixelSize: 4, border: 1, blackColor: '#141413', whiteColor: '#FFFFFF' }),
    [qrUrl],
  );
  const newsletterHtml = `<a href="${shortUrl}${utmSource ? utmQuery : '?utm_source=newsletter'}">${title.trim() || `Shop ${displayLink}`}${promoCode.trim() ? ` (${promoCode.trim().toUpperCase()} active)` : ''}</a>`;

  if (!open) return null;

  async function copy(id: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast(label);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      onToast('Could not copy to clipboard');
    }
  }

  async function handleFetchOg() {
    if (!url.trim()) return;
    try {
      const meta = await fetchMetatags(url.trim());
      if (meta.title) setTitle(meta.title);
      if (meta.description) setDescription(meta.description);
      if (meta.image) setImage(meta.image);
      onToast('Pulled social preview metadata');
    } catch {
      onToast('Could not fetch preview tags');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const payload: LinkInputPayload = {
        url: url.trim(),
        key: key.trim() || undefined,
        title: title.trim() || null,
        description: description.trim() || null,
        image: image.trim() || null,
        comments: comments.trim() || null,
        folderId: folderId || null,
        tagIds: selectedTags,
        promoCode: promoCode.trim().toUpperCase() || null,
        costCents: parseDollarsToCents(costDollars),
        trackConversion,
        utmSource: utmSource.trim() || null,
        utmMedium: utmMedium.trim() || null,
        utmCampaign: utmCampaign.trim() || null,
        ios: ios.trim() || null,
        android: android.trim() || null,
        geo: geoRules,
        qrStyle,
        ...(splitUrlB.trim()
          ? {
              testVariants: [
                { label: 'Page A', url: url.trim(), percentage: 50 },
                { label: 'Page B', url: splitUrlB.trim(), percentage: 50 },
              ],
            }
          : editingLink && editingLink.testVariants.length >= 2
            ? { testVariants: [] }
            : {}),
        password: password.trim() || undefined,
        expiresAt: expiresAt || null,
      };
      const saved = editingLink
        ? await updateLink(editingLink.id, payload)
        : await createLink(payload);
      onSaved(saved, !editingLink);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const msg = err instanceof Error ? err.message : 'Could not save link';
      if (code === 'PLAN_UPGRADE_REQUIRED' && onOpenBilling) {
        onToast(msg);
        onOpenBilling();
        return;
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="builder-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form id="link-builder-modal" className="modal-sheet modal-sheet-lg" onSubmit={handleSubmit}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="modal-header">
          <div>
            <div className="eyebrow" style={{ marginBottom: 2 }}>
              Share &amp; track
            </div>
            <h2 id="builder-modal-title" className="modal-title">
              {editingLink ? `Edit ${activeHost}/${editingLink.key}` : 'Create a Short Link'}
            </h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="split-2">
            <div className="surface-card" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
              <div className="field-group">
                <div className="field-label">
                  <label htmlFor="builder-url-input">Where should this link go?</label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ minHeight: 24, padding: '2px 6px', fontSize: 11 }}
                    onClick={() => void handleFetchOg()}
                  >
                    Auto-fill title
                  </button>
                </div>
                <input
                  id="builder-url-input"
                  className="input"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://yourstore.com/products/fall-kit"
                />
              </div>

              <div className="form-2col">
                <div className="field-group">
                  <div className="field-label">
                    <label htmlFor="builder-slug-input">Short link name</label>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ minHeight: 22, padding: '1px 5px', fontSize: 10.5 }}
                      onClick={() => setKey(randomSlug())}
                    >
                      Random
                    </button>
                  </div>
                  <input
                    id="builder-slug-input"
                    className="input mono"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="fall-kit"
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="builder-promo-input">
                    Backup discount code (optional)
                  </label>
                  <input
                    id="builder-promo-input"
                    className="input mono"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    placeholder="FALL15"
                  />
                </div>
              </div>

              <div
                style={{
                  background: 'var(--app-canvas)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--r-md)',
                  padding: 12,
                }}
              >
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginBottom: 4 }}>
                  LINK PREVIEW
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>
                  {title.trim() || `Brel — ${displayLink}`}
                </div>
                <div className="mono truncate" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {displayLink}
                  {promoCode.trim() ? ` · Discount code ${promoCode.trim()} saved` : ' · Sales & renewal tracking on'}
                </div>
              </div>

              <details style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                  More options (country/device links, password, expiry, tags)
                </summary>
                <div style={{ marginTop: 12, display: 'grid', gap: 12 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="builder-title-input">
                      Preview title
                    </label>
                    <input
                      id="builder-title-input"
                      className="input"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Fall Espresso Kit — Limited Release"
                    />
                  </div>
                  <div className="form-2col">
                    <div className="field-group">
                      <label className="field-label" htmlFor="builder-folder">
                        Folder
                      </label>
                      <select
                        id="builder-folder"
                        className="select"
                        value={folderId}
                        onChange={(e) => setFolderId(e.target.value)}
                      >
                        <option value="">None</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="builder-pw">
                        Link password
                      </label>
                      <input
                        id="builder-pw"
                        className="input"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Optional"
                      />
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="builder-cost-input">
                      Creator or promo fee ($, optional)
                    </label>
                    <input
                      id="builder-cost-input"
                      className="input mono"
                      inputMode="decimal"
                      value={costDollars}
                      onChange={(e) => setCostDollars(e.target.value)}
                      placeholder="e.g. 250 — shows return & profit in Overview"
                    />
                  </div>
                  {utmTemplates.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {utmTemplates.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setUtmSource(tpl.utmSource);
                            setUtmMedium(tpl.utmMedium);
                            setUtmCampaign(tpl.utmCampaign);
                            onToast(`Applied "${tpl.name}" channel tags`);
                          }}
                        >
                          {tpl.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="form-2col">
                    <input
                      className="input"
                      value={utmSource}
                      onChange={(e) => setUtmSource(e.target.value)}
                      placeholder="Where you're posting (e.g. youtube)"
                    />
                    <input
                      className="input"
                      value={utmMedium}
                      onChange={(e) => setUtmMedium(e.target.value)}
                      placeholder="Channel (e.g. social)"
                    />
                  </div>
                  <div className="form-2col">
                    <input
                      className="input"
                      value={ios}
                      onChange={(e) => setIos(e.target.value)}
                      placeholder="iPhone override URL"
                    />
                    <input
                      className="input"
                      value={android}
                      onChange={(e) => setAndroid(e.target.value)}
                      placeholder="Android override URL"
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      className="select"
                      style={{ width: 92 }}
                      value={geoCountry}
                      onChange={(e) => setGeoCountry(e.target.value)}
                    >
                      {['US', 'CA', 'GB', 'DE', 'JP', 'FR', 'AU'].map((cc) => (
                        <option key={cc} value={cc}>
                          {cc}
                        </option>
                      ))}
                    </select>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 160 }}
                      value={geoUrl}
                      onChange={(e) => setGeoUrl(e.target.value)}
                      placeholder="Country redirect URL"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        if (!geoUrl.trim()) return;
                        setGeoRules((prev) => ({ ...prev, [geoCountry]: geoUrl.trim() }));
                        setGeoUrl('');
                      }}
                    >
                      Add
                    </button>
                  </div>
                  {Object.keys(geoRules).length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {Object.entries(geoRules).map(([cc, dest]) => (
                        <button
                          key={cc}
                          type="button"
                          className="filter-chip mono"
                          onClick={() =>
                            setGeoRules((prev) => {
                              const next = { ...prev };
                              delete next[cc];
                              return next;
                            })
                          }
                        >
                          {cc} &rarr; {dest.slice(0, 24)} ×
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="form-2col">
                    <div className="field-group">
                      <label className="field-label" htmlFor="builder-exp">
                        Expires at
                      </label>
                      <input
                        id="builder-exp"
                        className="input"
                        type="datetime-local"
                        value={expiresAt}
                        onChange={(e) => setExpiresAt(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="builder-notes">
                        Internal note
                      </label>
                      <input
                        id="builder-notes"
                        className="input"
                        value={comments}
                        onChange={(e) => setComments(e.target.value)}
                        placeholder="YouTube review desc"
                      />
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="builder-split-b">
                      Split test Page B (optional — 50/50 split)
                    </label>
                    <input
                      id="builder-split-b"
                      className="input"
                      value={splitUrlB}
                      onChange={(e) => setSplitUrlB(e.target.value)}
                      placeholder="https://yourstore.com/products/alternate-page"
                    />
                  </div>
                  {tags.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {tags.map((t) => {
                        const active = selectedTags.includes(t.id);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() =>
                              setSelectedTags((prev) =>
                                active ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                              )
                            }
                          >
                            {t.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </details>

              {error && <div style={{ color: 'var(--danger-ink)', fontSize: 13 }}>{error}</div>}
            </div>

            {/* 4-Mode Real-World Embed Kit */}
            <div className="surface-card" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
              <div style={{ fontSize: 14.5, fontWeight: 700 }}>Ready-to-share formats</div>
              <div className="embed-grid-tabs" role="tablist" aria-label="Share format">
                <button
                  type="button"
                  role="tab"
                  aria-selected={embedMode === 'url'}
                  className={`btn btn-sm ${embedMode === 'url' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setEmbedMode('url')}
                >
                  Short Link
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={embedMode === 'html'}
                  className={`btn btn-sm ${embedMode === 'html' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setEmbedMode('html')}
                >
                  Email / Website
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={embedMode === 'qr'}
                  className={`btn btn-sm ${embedMode === 'qr' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setEmbedMode('qr')}
                >
                  QR Code
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={embedMode === 'phone'}
                  className={`btn btn-sm ${embedMode === 'phone' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setEmbedMode('phone')}
                >
                  Send to Phone
                </button>
              </div>

              {embedMode === 'url' && (
                <div style={{ display: 'grid', gap: 8 }}>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    READY FOR YOUTUBE DESCRIPTION OR BIO
                  </div>
                  <div className="sandbox-preview" style={{ gap: 8 }}>
                    <code className="mono truncate" style={{ fontSize: 12.5, border: 'none', background: 'none', padding: 0, flex: 1 }}>
                      {shortUrl}
                      {utmQuery}
                    </code>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void copy('url', `${shortUrl}${utmQuery}`, 'Copied short link')}
                    >
                      {copiedId === 'url' ? <Check size={14} /> : <Copy size={14} />}
                      Copy
                    </button>
                  </div>
                </div>
              )}

              {embedMode === 'html' && (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    PASTE INTO BEEHIIV, SUBSTACK, OR WORDPRESS
                  </div>
                  <pre>{newsletterHtml}</pre>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void copy('html', newsletterHtml, 'Copied email / website snippet')}
                  >
                    {copiedId === 'html' ? <Check size={14} /> : <Copy size={14} />}
                    Copy Snippet
                  </button>
                </div>
              )}

              {embedMode === 'qr' && (
                <QrStudioPanel
                  compact
                  qrUrl={qrUrl}
                  displayLink={displayLink}
                  slug={effectiveSlug}
                  value={qrStyle}
                  onChange={setQrStyle}
                  onToast={onToast}
                />
              )}

              {embedMode === 'phone' && (
                <div style={{ display: 'grid', gap: 10 }}>
                  <strong style={{ fontSize: 14 }}>Hand off straight to your iPhone</strong>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    Creating on desktop but posting an Instagram Story sticker on your phone? Scan with your phone camera
                    or tap Share to copy instantly.
                  </p>
                  <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div
                      className="qr-svg-wrap"
                      style={{
                        width: 84,
                        height: 84,
                        border: '1px solid var(--line)',
                        borderRadius: 8,
                        padding: 4,
                        background: '#fff',
                        flexShrink: 0,
                      }}
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={async () => {
                        if (navigator.share) {
                          await navigator.share({ title: title || effectiveSlug, url: shortUrl }).catch(() => {});
                        } else {
                          await copy('phone', shortUrl, 'Copied link for mobile paste');
                        }
                      }}
                    >
                      <Share2 size={14} /> Share / Push Link
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="sheet-footer">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button id="builder-save-btn" type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : editingLink ? 'Save Changes' : 'Create Link'}
          </button>
        </div>
      </form>
    </div>
  );
}
