import { useMemo, useState } from 'react';
import { Pencil, Plus, Share2 } from 'lucide-react';
import { formatShortLinkDisplay, type ShortLinkRecord } from '../api.js';
import { formatCurrency } from '../analytics/insights.js';
import { computeRoi, formatRoas } from '../analytics/phase3.js';
import { SponsorReportModal } from './SponsorReportModal.js';

interface PartnersViewProps {
  links: ShortLinkRecord[];
  defaultDomain?: string | null;
  shortHost?: string;
  displayShortHost?: string;
  userName?: string;
  onCreateLink: () => void;
  onEditLink: (link: ShortLinkRecord) => void;
  onInspectSlug: (slug: string) => void;
  onToast: (msg: string) => void;
}

export function PartnersView({
  links,
  defaultDomain,
  shortHost = '',
  displayShortHost = 'brel.cc',
  userName = '',
  onCreateLink,
  onEditLink,
  onInspectSlug,
  onToast,
}: PartnersViewProps) {
  const [reportLink, setReportLink] = useState<ShortLinkRecord | null>(null);

  const partnerLinks = useMemo(
    () =>
      links
        .filter((l) => Boolean((l.promoCode && l.promoCode.trim()) || (l.costCents !== null && l.costCents > 0)))
        .sort((a, b) => b.saleAmountCents - a.saleAmountCents),
    [links],
  );

  const totals = useMemo(() => {
    let sales = 0;
    let orders = 0;
    let fees = 0;
    for (const l of partnerLinks) {
      sales += l.saleAmountCents;
      orders += l.sales;
      if (l.costCents && l.costCents > 0) fees += l.costCents;
    }
    return { sales, orders, fees };
  }, [partnerLinks]);

  return (
    <div id="partners-view">
      <div className="page-header">
        <div>
          <div className="eyebrow">Creators &amp; Codes</div>
          <h1 className="page-title">Partners</h1>
          <p className="page-subtitle">
            Links with a backup discount code or creator fee show up here. 0% Brel markup on payouts.
          </p>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={onCreateLink}>
            <Plus size={14} /> Add partner link
          </button>
        </div>
      </div>

      <div className="v2-partner-kpis">
        <div className="kpi-card">
          <div className="kpi-label">Active Partner Links</div>
          <div className="kpi-val">{partnerLinks.length}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Partner Net Sales</div>
          <div className="kpi-val">{formatCurrency(totals.sales)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Tracked Orders</div>
          <div className="kpi-val">{totals.orders.toLocaleString()}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Recorded Creator Fees</div>
          <div className="kpi-val">{formatCurrency(totals.fees)}</div>
        </div>
      </div>

      <div className="v2-roadmap-note" role="note">
        <strong>Coming next in Step 1:</strong> commission percentages, a 14-day refund hold window, leak flags for no-click coupon orders, live creator pages, and Wise / Mercury ACH batch CSV exports (plus a year-end 1099 summary for US creators over the 2026 $2,000 threshold).
      </div>

      {partnerLinks.length === 0 ? (
        <div className="surface-card v2-empty-card">
          <strong style={{ fontSize: 15 }}>No partner links yet</strong>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)', maxWidth: 460 }}>
            Add a backup discount code or creator fee to any short link. Brel will track net sales and return here automatically.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={onCreateLink}>
            <Plus size={14} /> Add partner link
          </button>
        </div>
      ) : (
        <div className="surface-card v2-table-card">
          <table className="v2-ledger-table">
            <thead>
              <tr>
                <th>Partner Link</th>
                <th>Backup Code</th>
                <th className="num">Orders</th>
                <th className="num">Net Sales</th>
                <th className="num">Fee / ROAS</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {partnerLinks.map((link) => {
                const info = formatShortLinkDisplay(link.key, defaultDomain, shortHost, displayShortHost);
                const roi = computeRoi(link.saleAmountCents, link.costCents);
                return (
                  <tr key={link.id}>
                    <td>
                      <button
                        type="button"
                        className="v2-link-btn"
                        onClick={() => onInspectSlug(link.key)}
                      >
                        <strong>{link.title || `/${link.key}`}</strong>
                        <span className="mono v2-subline">{info.displayText}</span>
                      </button>
                    </td>
                    <td>
                      {link.promoCode ? (
                        <span className="v2-code-pill mono">{link.promoCode}</span>
                      ) : (
                        <span className="v2-subline">None</span>
                      )}
                    </td>
                    <td className="num mono">{link.sales.toLocaleString()}</td>
                    <td className="num mono">
                      <strong>{formatCurrency(link.saleAmountCents)}</strong>
                    </td>
                    <td className="num mono">
                      {link.costCents ? (
                        <>
                          <div>{formatRoas(roi?.roas ?? null)}</div>
                          <div className="v2-subline">{formatCurrency(link.costCents)} fee</div>
                        </>
                      ) : (
                        <span className="v2-subline">No fee set</span>
                      )}
                    </td>
                    <td className="num">
                      <div className="v2-row-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setReportLink(link)}
                        >
                          <Share2 size={13} /> Sponsor link
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Edit ${link.key}`}
                          onClick={() => onEditLink(link)}
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="v2-mobile-cards">
            {partnerLinks.map((link) => {
              const info = formatShortLinkDisplay(link.key, defaultDomain, shortHost, displayShortHost);
              const roi = computeRoi(link.saleAmountCents, link.costCents);
              return (
                <div key={link.id} className="v2-mobile-card">
                  <div className="v2-mobile-card-top">
                    <button
                      type="button"
                      className="v2-link-btn"
                      onClick={() => onInspectSlug(link.key)}
                    >
                      <strong className="truncate" style={{ display: 'block', fontSize: 14 }}>
                        {link.title || `/${link.key}`}
                      </strong>
                      <span className="mono v2-subline">{info.displayText}</span>
                    </button>
                    {link.promoCode && <span className="v2-code-pill mono">{link.promoCode}</span>}
                  </div>
                  <div className="v2-mobile-metrics mono">
                    <div>
                      <span>Orders</span>
                      {link.sales.toLocaleString()}
                    </div>
                    <div>
                      <span>Net Sales</span>
                      <strong>{formatCurrency(link.saleAmountCents)}</strong>
                    </div>
                    <div>
                      <span>ROAS</span>
                      {link.costCents ? formatRoas(roi?.roas ?? null) : 'No fee'}
                    </div>
                  </div>
                  <div className="v2-row-actions" style={{ justifyContent: 'flex-start' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setReportLink(link)}
                    >
                      <Share2 size={13} /> Sponsor link
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onEditLink(link)}
                    >
                      <Pencil size={13} /> Edit
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {reportLink && (
        <SponsorReportModal
          open={Boolean(reportLink)}
          link={reportLink}
          defaultBrandName={userName}
          onClose={() => setReportLink(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
