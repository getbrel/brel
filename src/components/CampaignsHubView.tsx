import { useMemo } from 'react';
import { ArrowRight, FolderHeart, Link2, Megaphone } from 'lucide-react';
import type {
  AnalyticsEventRecord,
  FolderRecord,
  ShortLinkRecord,
  TagRecord,
  UtmTemplateRecord,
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
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenConnections}
              >
                Open setup <ArrowRight size={14} />
              </button>
            </div>
          </div>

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
                  </tr>
                </thead>
                <tbody>
                  {directRows.map((row) => (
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
                    </tr>
                  ))}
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
