import { useMemo, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Check,
  Copy,
  ExternalLink,
  FolderCog,
  Pencil,
  Plus,
  QrCode,
  Search,
  Share2,
  Split,
  Trash2,
} from 'lucide-react';
import {
  createLink,
  deleteLink,
  formatShortLinkDisplay,
  updateLink,
  type FolderRecord,
  type QrStyleConfig,
  type ShortLinkRecord,
  type TagRecord,
} from '../api.js';
import { DEFAULT_QR_STYLE, QrStudioPanel } from './QrStudioPanel.js';
import { SponsorReportModal } from './SponsorReportModal.js';
import { SplitTestModal } from './SplitTestModal.js';

interface LinksViewProps {
  links: ShortLinkRecord[];
  tags: TagRecord[];
  folders: FolderRecord[];
  defaultDomain?: string | null;
  shortHost?: string;
  displayShortHost?: string;
  userName?: string;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onCreateLink: () => void;
  onEditLink: (link: ShortLinkRecord) => void;
  onInspectLinkAnalytics: (slug: string) => void;
  onOpenCollections: () => void;
  onToast: (msg: string) => void;
}

export function formatMoney(cents: number): string {
  const dollars = cents / 100;
  if (cents % 100 === 0) return `$${dollars.toLocaleString()}`;
  return `$${dollars.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'brel.cc';
  }
}

function monogramForHost(host: string): string {
  const letters = host.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return letters.slice(0, 2) || 'BR';
}

type EmbedTab = 'url' | 'html' | 'qr' | 'phone';

export function LinksView({
  links,
  folders,
  defaultDomain,
  shortHost = '',
  displayShortHost = 'brel.cc',
  userName = '',
  loading,
  onRefresh,
  onCreateLink,
  onEditLink,
  onInspectLinkAnalytics,
  onOpenCollections,
  onToast,
}: LinksViewProps) {
  const [quickUrl, setQuickUrl] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [embedOpenId, setEmbedOpenId] = useState<string | null>(null);
  const [embedTab, setEmbedTab] = useState<EmbedTab>('url');
  const [qrDrafts, setQrDrafts] = useState<Record<string, QrStyleConfig>>({});
  const [qrSavingId, setQrSavingId] = useState<string | null>(null);
  const [reportLink, setReportLink] = useState<ShortLinkRecord | null>(null);
  const [splitLink, setSplitLink] = useState<ShortLinkRecord | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return links.filter((link) => {
      if (folderFilter !== 'all' && link.folderId !== folderFilter) return false;
      if (!q) return true;
      return (
        link.key.toLowerCase().includes(q) ||
        link.url.toLowerCase().includes(q) ||
        (link.title ?? '').toLowerCase().includes(q)
      );
    });
  }, [links, search, folderFilter]);

  async function handleQuickShorten(e: FormEvent) {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    setQuickBusy(true);
    try {
      const normalized = /^https?:\/\//i.test(quickUrl.trim()) ? quickUrl.trim() : `https://${quickUrl.trim()}`;
      const created = await createLink({ url: normalized, trackConversion: true });
      setQuickUrl('');
      await onRefresh();
      const info = formatShortLinkDisplay(created.key, defaultDomain, shortHost, displayShortHost);
      onToast(`Created ${info.displayText}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not shorten URL');
    } finally {
      setQuickBusy(false);
    }
  }

  async function copy(id: string, text: string, msg: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast(msg);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      onToast('Could not copy');
    }
  }

  async function handleDelete(link: ShortLinkRecord) {
    try {
      await deleteLink(link.id);
      await onRefresh();
      const info = formatShortLinkDisplay(link.key, defaultDomain, shortHost, displayShortHost);
      onToast(`Deleted ${info.displayText}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete link');
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="eyebrow">Share anywhere</div>
          <h1 className="page-title">Your Links</h1>
          <p className="page-subtitle">
            Short links with all-time click and sales history, lifetime repeat renewal tracking, and an adjustable click window (default 90 days, up to 1 year).
          </p>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenCollections}>
            <FolderCog size={14} /> Folders
          </button>
          <button type="button" className="btn btn-primary btn-sm desktop-only-cta" onClick={onCreateLink}>
            <Plus size={14} /> New Link
          </button>
        </div>
      </div>

      <form
        className="surface-card"
        style={{ padding: 14, marginBottom: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
        onSubmit={handleQuickShorten}
      >
        <input
          id="quick-shorten-input"
          className="input"
          style={{ flex: '1 1 200px', minWidth: 0 }}
          value={quickUrl}
          onChange={(e) => setQuickUrl(e.target.value)}
          placeholder="Paste any link from your store or website…"
        />
        <button id="quick-shorten-btn" type="submit" className="btn btn-primary" disabled={quickBusy}>
          {quickBusy ? 'Creating…' : 'Create Short Link'}
        </button>
      </form>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-muted)' }}
          />
          <input
            id="links-search-input"
            className="input"
            style={{ paddingLeft: 36 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search your links…"
          />
        </div>
        {folders.length > 0 && (
          <select
            className="select"
            style={{ width: 'auto', minWidth: 160 }}
            value={folderFilter}
            onChange={(e) => setFolderFilter(e.target.value)}
            aria-label="Filter by folder"
          >
            <option value="all">All folders</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading && links.length === 0 ? (
        <div className="surface-card" style={{ color: 'var(--ink-muted)', fontSize: 14 }}>
          Loading links…
        </div>
      ) : filtered.length === 0 ? (
        <div className="surface-card" style={{ display: 'grid', gap: 12, justifyItems: 'start' }}>
          <strong style={{ fontSize: 15 }}>No links yet.</strong>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={onCreateLink}>
              Create First Link
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }}>
          {filtered.map((link) => {
            const host = getHostname(link.url);
            const shortInfo = formatShortLinkDisplay(link.key, defaultDomain, shortHost, displayShortHost);
            const shortUrl = shortInfo.copyUrl;
            const displaySlug = shortInfo.displayText;
            const isEmbedOpen = embedOpenId === link.id;
            const qrUrl = shortInfo.qrUrl;
            const htmlSnippet = `<a href="${shortUrl}?utm_source=newsletter">${link.title || `Shop ${displaySlug}`}${link.promoCode ? ` (${link.promoCode} active)` : ''}</a>`;
            const epcCents = link.clicks > 0 ? Math.round(link.saleAmountCents / link.clicks) : 0;
            const qrStyle: QrStyleConfig = qrDrafts[link.id] ?? link.qrStyle ?? {
              ...DEFAULT_QR_STYLE,
              brandTitle: userName || 'Brel',
              logoText: (userName || 'b').slice(0, 2).toUpperCase(),
            };
            const hasSplitTest = link.testVariants.length >= 2;
            const splitWon = link.abWinnerIndex !== null;

            return (
              <article key={link.id} className="link-row-card" data-link-slug={link.key}>
                <div className="link-row-top">
                  <div className="link-row-main">
                    <div className="link-favicon" aria-hidden="true">
                      {monogramForHost(host)}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontSize: 14 }}>
                          <span className="short-url-host">{shortInfo.hostLabel}/</span>
                          <span className="short-url-slug">{link.key}</span>
                        </span>
                        {link.promoCode && <span className="pill-neutral">{link.promoCode}</span>}
                        {hasSplitTest && (
                          <span className={splitWon ? 'pill-yes' : 'pill-amber'}>
                            {splitWon ? 'Winner' : 'A/B'}
                          </span>
                        )}
                        {link.saleAmountCents > 0 && (
                          <span className="pill-yes">{formatMoney(link.saleAmountCents)}</span>
                        )}
                      </div>
                      <div className="truncate" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {link.title || host} · {host}
                      </div>
                    </div>
                  </div>

                  <div className="link-row-metrics">
                    <span className="mono ledger-hide-sm" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {link.clicks.toLocaleString()} clicks · {formatMoney(epcCents)}/click
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void copy(link.id, shortUrl, `Copied ${displaySlug}`)}
                    >
                      {copiedId === link.id ? <Check size={14} /> : <Copy size={14} />}
                      Copy
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${isEmbedOpen ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => {
                        setEmbedOpenId(isEmbedOpen ? null : link.id);
                        setEmbedTab('url');
                      }}
                    >
                      <QrCode size={14} /> Share &amp; QR
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      title="A/B Split Test"
                      onClick={() => setSplitLink(link)}
                    >
                      <Split size={14} /> Split Test
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      title="Share Report"
                      onClick={() => setReportLink(link)}
                    >
                      <Share2 size={14} /> Share Report
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Revenue for ${displaySlug}`}
                      title="Inspect revenue"
                      onClick={() => onInspectLinkAnalytics(link.key)}
                    >
                      <BarChart3 size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Edit ${displaySlug}`}
                      title="Edit link"
                      onClick={() => onEditLink(link)}
                    >
                      <Pencil size={15} />
                    </button>
                    <a
                      className="icon-btn"
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open destination for ${displaySlug}`}
                    >
                      <ExternalLink size={15} />
                    </a>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: 'var(--danger-ink)' }}
                      aria-label={`Delete ${displaySlug}`}
                      title="Delete link"
                      onClick={() => void handleDelete(link)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {isEmbedOpen && (
                  <div className="embed-drawer">
                    <div className="embed-grid-tabs" role="tablist" aria-label="Embed format">
                      {(['url', 'html', 'qr', 'phone'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          role="tab"
                          aria-selected={embedTab === t}
                          className={`btn btn-sm ${embedTab === t ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setEmbedTab(t)}
                        >
                          {t === 'url' ? 'Short Link' : t === 'html' ? 'Email / Website' : t === 'qr' ? 'QR Code' : 'Phone'}
                        </button>
                      ))}
                    </div>

                    {embedTab === 'url' && (
                      <div className="sandbox-preview">
                        <code className="mono truncate" style={{ border: 'none', background: 'none', padding: 0, flex: 1 }}>
                          {shortUrl}
                        </code>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void copy(`${link.id}-url`, shortUrl, 'Copied short link')}
                        >
                          Copy Link
                        </button>
                      </div>
                    )}

                    {embedTab === 'html' && (
                      <div style={{ display: 'grid', gap: 8 }}>
                        <pre>{htmlSnippet}</pre>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ justifySelf: 'start' }}
                          onClick={() => void copy(`${link.id}-html`, htmlSnippet, 'Copied email / website snippet')}
                        >
                          Copy Snippet
                        </button>
                      </div>
                    )}

                    {embedTab === 'qr' && (
                      <QrStudioPanel
                        qrUrl={qrUrl}
                        displayLink={displaySlug}
                        slug={link.key}
                        value={qrStyle}
                        saving={qrSavingId === link.id}
                        onChange={(next) => setQrDrafts((prev) => ({ ...prev, [link.id]: next }))}
                        onSave={async (next) => {
                          setQrSavingId(link.id);
                          try {
                            await updateLink(link.id, { qrStyle: next });
                            await onRefresh();
                            onToast('Saved QR code style');
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'Could not save QR style');
                          } finally {
                            setQrSavingId(null);
                          }
                        }}
                        onToast={onToast}
                      />
                    )}

                    {embedTab === 'phone' && (
                      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                          Scan or copy to paste <code>{displaySlug}</code> into Instagram Story stickers.
                        </span>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void copy(`${link.id}-ph`, shortUrl, 'Ready to paste on phone')}
                        >
                          Copy for Mobile
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <SponsorReportModal
        open={Boolean(reportLink)}
        link={reportLink}
        defaultBrandName={userName}
        onClose={() => setReportLink(null)}
        onToast={onToast}
      />

      <SplitTestModal
        open={Boolean(splitLink)}
        link={splitLink}
        onClose={() => setSplitLink(null)}
        onChanged={onRefresh}
        onToast={onToast}
      />
    </div>
  );
}
