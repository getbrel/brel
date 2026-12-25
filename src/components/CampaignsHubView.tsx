import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, FolderHeart, Link2, Megaphone, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  createAdSpend,
  deleteAdSpend,
  importAdSpendCsv,
  type AdFeedbackConfig,
  type AdSpendEntryRecord,
  type AnalyticsEventRecord,
  type FolderRecord,
  type ShortLinkRecord,
  type TagRecord,
  type UtmTemplateRecord,
} from '../api.js';
import { aggregateDirectCampaigns } from '../analytics/direct.js';
import { formatCurrency, formatPct } from '../analytics/insights.js';
import { LinksView } from './LinksView.js';
import { LibraryView } from './ManageViews.js';

export type CampaignsSubTab = 'direct' | 'links' | 'library';

interface CampaignsHubViewProps {
  activeTab: CampaignsSubTab;
  onChangeTab: (tab: CampaignsSubTab) => void;
  events: AnalyticsEventRecord[];
  links: ShortLinkRecord[];
  tags: TagRecord[];
  folders: FolderRecord[];
  utmTemplates: UtmTemplateRecord[];
  adSpend?: AdSpendEntryRecord[];
  adFeedback?: AdFeedbackConfig | null;
  defaultDomain?: string | null;
  shortHost?: string;
  displayShortHost?: string;
  userName?: string;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onCreateLink: () => void;
  onEditLink: (link: ShortLinkRecord) => void;
  onInspectSlug: (slug: string) => void;
  onOpenConnections: () => void;
  onToast: (msg: string) => void;
}

export function CampaignsHubView({
  activeTab,
  onChangeTab,
  events,
  links,
  tags,
  folders,
  utmTemplates,
  adSpend = [],
  adFeedback = null,
  defaultDomain,
  shortHost,
  displayShortHost,
  userName,
  loading,
  onRefresh,
  onCreateLink,
  onEditLink,
  onInspectSlug,
  onOpenConnections,
  onToast,
}: CampaignsHubViewProps) {
  const directRows = useMemo(() => aggregateDirectCampaigns(events), [events]);
  const [spendModalOpen, setSpendModalOpen] = useState(false);
  const [spendDate, setSpendDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [spendPlatform, setSpendPlatform] = useState<'meta' | 'google' | 'tiktok' | 'other'>('meta');
  const [spendCampaign, setSpendCampaign] = useState('');
  const [spendDollars, setSpendDollars] = useState('');
  const [csvText, setCsvText] = useState('');
  const [spendBusy, setSpendBusy] = useState(false);

  const spendStats = useMemo(() => {
    const byCamp = new Map<string, number>();
    let totalSpendCents = 0;
    for (const s of adSpend) {
      totalSpendCents += s.spendCents;
      const key = s.campaignName.trim().toLowerCase();
      if (key) byCamp.set(key, (byCamp.get(key) || 0) + s.spendCents);
    }
    const totalDirectNetCents = directRows.reduce((acc, r) => acc + r.netCents, 0);
    return {
      byCamp,
      totalSpendCents,
      totalDirectNetCents,
      roas: totalSpendCents > 0 ? totalDirectNetCents / totalSpendCents : null,
    };
  }, [adSpend, directRows]);

  const syncedPlatforms = useMemo(() => {
    const set = new Set<string>();
    if ((adFeedback?.sentMeta30d ?? 0) > 0) set.add('meta');
    if ((adFeedback?.sentGoogle30d ?? 0) > 0) set.add('google');
    return set;
  }, [adFeedback]);

  async function handleAddSpend(e: FormEvent) {
    e.preventDefault();
    const dollars = Number(spendDollars);
    if (!Number.isFinite(dollars) || dollars <= 0) return;
    setSpendBusy(true);
    try {
      await createAdSpend({
        spendDate,
        platform: spendPlatform,
        campaignName: spendCampaign.trim(),
        spendCents: Math.round(dollars * 100),
      });
      setSpendDollars('');
      setSpendCampaign('');
      await onRefresh();
      onToast('Saved ad spend entry.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save ad spend.');
    } finally {
      setSpendBusy(false);
    }
  }

  async function handleImportSpendCsv() {
    if (!csvText.trim()) return;
    setSpendBusy(true);
    try {
      const res = await importAdSpendCsv(csvText);
      setCsvText('');
      await onRefresh();
      onToast(`Imported ${res.imported} row(s)${res.skipped > 0 ? `, skipped ${res.skipped}` : ''}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not import CSV.');
    } finally {
      setSpendBusy(false);
    }
  }

  async function handleDeleteSpend(id: string) {
    try {
      await deleteAdSpend(id);
      await onRefresh();
      onToast('Removed ad spend entry.');
    } catch {
      onToast('Could not remove entry.');
    }
  }

  return (
    <div className="v2-hub">
      <div className="v2-hub-tabs" role="tablist" aria-label="Campaign views">
        <button
          id="camp-tab-direct"
          type="button"
          role="tab"
          aria-selected={activeTab === 'direct'}
          className={`v2-hub-tab ${activeTab === 'direct' ? 'active' : ''}`}
          onClick={() => onChangeTab('direct')}
        >
          <Megaphone size={14} aria-hidden="true" />
          Direct Ad Links
          {directRows.length > 0 && <span className="nav-pill">{directRows.length}</span>}
        </button>
        <button
          id="camp-tab-links"
          type="button"
          role="tab"
          aria-selected={activeTab === 'links'}
          className={`v2-hub-tab ${activeTab === 'links' ? 'active' : ''}`}
          onClick={() => onChangeTab('links')}
        >
          <Link2 size={14} aria-hidden="true" />
          Short Links &amp; QR
          <span className="nav-pill">{links.length}</span>
        </button>
        <button
          id="camp-tab-library"
          type="button"
          role="tab"
          aria-selected={activeTab === 'library'}
          className={`v2-hub-tab ${activeTab === 'library' ? 'active' : ''}`}
          onClick={() => onChangeTab('library')}
        >
          <FolderHeart size={14} aria-hidden="true" />
          Folders, Tags &amp; UTMs
        </button>
      </div>

      {activeTab === 'direct' && (
        <section id="direct-campaigns-view">
          <div className="page-header">
            <div>
              <div className="eyebrow">No redirects needed</div>
              <h1 className="page-title">Direct Ad Links</h1>
              <p className="page-subtitle">
                Reads your normal ad links straight on your store. No short link needed.
              </p>
            </div>
            <div className="page-header-actions">
              <button
                id="log-ad-spend-btn"
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setSpendModalOpen(true)}
              >
                <Plus size={14} /> Log Ad Spend
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenConnections}
              >
                Open setup <ArrowRight size={14} />
              </button>
            </div>
          </div>

          {(spendStats.totalSpendCents > 0 || syncedPlatforms.size > 0) && (
            <div className="v2-blended-strip" id="direct-roas-strip">
              <div>
                <span className="kpi-label">Logged Ad Spend</span>
                <strong className="mono">{formatCurrency(spendStats.totalSpendCents)}</strong>
              </div>
              <div>
                <span className="kpi-label">Direct Net Sales</span>
                <strong className="mono">{formatCurrency(spendStats.totalDirectNetCents)}</strong>
              </div>
              <div>
                <span className="kpi-label">Direct ROAS</span>
                <strong className="mono" style={{ color: 'var(--emerald-ink)' }}>
                  {spendStats.roas !== null ? `${spendStats.roas.toFixed(2)}x` : 'N/A'}
                </strong>
              </div>
            </div>
          )}

          {directRows.length === 0 ? (
            <div className="surface-card v2-empty-card">
              <strong style={{ fontSize: 15 }}>No direct ad visits yet</strong>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)', maxWidth: 480 }}>
                Connect Shopify or paste the tracking line from Connections onto your site. Once someone clicks a Meta, Google, TikTok, email, or ChatGPT link, it shows up right here.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenConnections}>
                Go to Connections
              </button>
            </div>
          ) : (
            <div className="surface-card v2-table-card">
              <table className="v2-ledger-table">
                <thead>
                  <tr>
                    <th>Campaign &amp; Landing Page</th>
                    <th>Source</th>
                    <th className="num">Visits</th>
                    <th className="num">Orders</th>
                    <th className="num">Buy Rate</th>
                    <th className="num">Net Sales</th>
                    <th className="num">ROAS / Sync</th>
                  </tr>
                </thead>
                <tbody>
                  {directRows.map((row) => {
                    const campSpend = spendStats.byCamp.get(row.campaignLabel.toLowerCase()) || 0;
                    const campRoas = campSpend > 0 ? row.netCents / campSpend : null;
                    const isSynced = syncedPlatforms.has(row.adPlatform);
                    return (
                      <tr
                        key={row.slug}
                        className="v2-clickable-row"
                        onClick={() => onInspectSlug(row.slug)}
                      >
                        <td>
                          <strong style={{ display: 'block', color: 'var(--ink)' }}>{row.campaignLabel}</strong>
                          <span className="mono v2-subline">{row.landingPath}</span>
                        </td>
                        <td>
                          <span className={`v2-source-pill ${row.adPlatform === 'ai' ? 'neutral' : ''}`}>
                            {row.howCaught}
                          </span>
                        </td>
                        <td className="num mono">{row.clicks.toLocaleString()}</td>
                        <td className="num mono">{row.orders.toLocaleString()}</td>
                        <td className="num mono">{formatPct(row.buyRate)}</td>
                        <td className="num mono">
                          <strong>{formatCurrency(row.netCents)}</strong>
                        </td>
                        <td className="num">
                          {campRoas !== null ? (
                            <span className="mono" style={{ fontWeight: 700, color: 'var(--emerald-ink)', display: 'block' }}>
                              {campRoas.toFixed(2)}x
                            </span>
                          ) : null}
                          {isSynced ? (
                            <span className="pill-yes">{row.adPlatform === 'meta' ? 'Meta synced' : 'Google synced'}</span>
                          ) : campRoas === null ? (
                            <span className="v2-subline">No spend</span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <div className="v2-mobile-cards">
                {directRows.map((row) => (
                  <button
                    key={row.slug}
                    type="button"
                    className="v2-mobile-card"
                    onClick={() => onInspectSlug(row.slug)}
                  >
                    <div className="v2-mobile-card-top">
                      <div style={{ minWidth: 0, textAlign: 'left' }}>
                        <strong className="truncate" style={{ display: 'block', fontSize: 14 }}>
                          {row.campaignLabel}
                        </strong>
                        <span className="mono v2-subline">{row.landingPath}</span>
                      </div>
                      <span className={`v2-source-pill ${row.adPlatform === 'ai' ? 'neutral' : ''}`}>
                        {row.platformLabel}
                      </span>
                    </div>
                    <div className="v2-mobile-metrics mono">
                      <div>
                        <span>Visits</span>
                        {row.clicks.toLocaleString()}
                      </div>
                      <div>
                        <span>Buy Rate</span>
                        {formatPct(row.buyRate)}
                      </div>
                      <div>
                        <span>Net Sales</span>
                        <strong>{formatCurrency(row.netCents)}</strong>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {spendModalOpen && (
            <div
              className="modal-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Log ad spend"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSpendModalOpen(false);
              }}
            >
              <div className="modal-sheet" style={{ maxWidth: 520 }}>
                <div className="sheet-grabber" aria-hidden="true" />
                <div className="modal-header">
                  <div>
                    <div className="eyebrow">Blended ROAS</div>
                    <h2 className="modal-title">Log Ad Spend</h2>
                  </div>
                  <button type="button" className="icon-btn" aria-label="Close" onClick={() => setSpendModalOpen(false)}>
                    <X size={18} />
                  </button>
                </div>
                <div className="sheet-body" style={{ display: 'grid', gap: 14 }}>
                  <form onSubmit={handleAddSpend} className="surface-card-tight" style={{ display: 'grid', gap: 10 }}>
                    <div className="form-2col">
                      <div className="field-group">
                        <label className="field-label" htmlFor="spd-date">Date</label>
                        <input id="spd-date" className="input mono" type="date" value={spendDate} onChange={(e) => setSpendDate(e.target.value)} required />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="spd-platform">Platform</label>
                        <select id="spd-platform" className="select" value={spendPlatform} onChange={(e) => setSpendPlatform(e.target.value as 'meta' | 'google' | 'tiktok' | 'other')}>
                          <option value="meta">Meta</option>
                          <option value="google">Google</option>
                          <option value="tiktok">TikTok</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                    </div>
                    <div className="form-2col">
                      <div className="field-group">
                        <label className="field-label" htmlFor="spd-campaign">Campaign name</label>
                        <input id="spd-campaign" className="input" value={spendCampaign} onChange={(e) => setSpendCampaign(e.target.value)} placeholder="spring_retarget" />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="spd-amount">Spend ($)</label>
                        <input id="spd-amount" className="input mono" type="number" min="0.01" step="0.01" value={spendDollars} onChange={(e) => setSpendDollars(e.target.value)} placeholder="150.00" required />
                      </div>
                    </div>
                    <button id="spd-save-btn" type="submit" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }} disabled={spendBusy}>
                      Add Spend
                    </button>
                  </form>

                  <div className="surface-card-tight" style={{ display: 'grid', gap: 8 }}>
                    <label className="field-label" htmlFor="spd-csv">Or paste CSV (date,platform,campaign,spend)</label>
                    <textarea id="spd-csv" className="input mono" rows={3} value={csvText} onChange={(e) => setCsvText(e.target.value)} placeholder="2026-12-20,meta,spring_retarget,120.00" />
                    <button type="button" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} disabled={spendBusy || !csvText.trim()} onClick={() => void handleImportSpendCsv()}>
                      <Upload size={13} /> Import CSV
                    </button>
                  </div>

                  {adSpend.length > 0 && (
                    <div style={{ display: 'grid', gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>Logged Entries</strong>
                      {adSpend.slice(0, 8).map((item) => (
                        <div key={item.id} className="v2-flag-row">
                          <span className="mono" style={{ fontSize: 12.5 }}>
                            {item.spendDate} · {item.platform} · {item.campaignName || 'General'} · <strong>{formatCurrency(item.spendCents)}</strong>
                          </span>
                          <button type="button" className="icon-btn" aria-label="Delete spend entry" onClick={() => void handleDeleteSpend(item.id)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="sheet-footer">
                  <span />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSpendModalOpen(false)}>Close</button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'links' && (
        <LinksView
          links={links}
          tags={tags}
          folders={folders}
          defaultDomain={defaultDomain}
          shortHost={shortHost}
          displayShortHost={displayShortHost}
          userName={userName}
          loading={loading}
          onRefresh={onRefresh}
          onCreateLink={onCreateLink}
          onEditLink={onEditLink}
          onInspectLinkAnalytics={onInspectSlug}
          onOpenCollections={() => onChangeTab('library')}
          onToast={onToast}
        />
      )}

      {activeTab === 'library' && (
        <LibraryView
          folders={folders}
          tags={tags}
          templates={utmTemplates}
          links={links}
          onBackToLinks={() => onChangeTab('links')}
          onReload={onRefresh}
          onToast={onToast}
        />
      )}
    </div>
  );
}
