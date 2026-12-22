import { useMemo, useState } from 'react';
import { QrCode, Search } from 'lucide-react';
import type { AnalyticsEventRecord, ShortLinkRecord } from '../api.js';

interface EventsViewProps {
  events: AnalyticsEventRecord[];
  links: ShortLinkRecord[];
  embedded?: boolean;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

function renderEventBadge(ev: AnalyticsEventRecord) {
  const tone =
    ev.saleStatus === 'refunded' || ev.saleStatus === 'dispute_lost'
      ? 'red'
      : ev.saleStatus === 'disputed' || ev.saleStatus === 'partial_refund'
        ? 'orange'
        : ev.eventType === 'sale'
          ? 'green'
          : ev.eventType === 'lead'
            ? 'purple'
            : 'tint';

  const label =
    ev.eventType === 'sale'
      ? ev.saleStatus === 'refunded'
        ? 'Refunded'
        : ev.saleStatus === 'disputed'
          ? 'Dispute Hold'
          : ev.saleStatus === 'dispute_lost'
            ? 'Dispute Lost'
            : ev.saleStatus === 'partial_refund'
              ? `Partial $${(ev.saleAmountCents / 100).toFixed(0)}`
              : ev.saleStatus === 'dispute_won'
                ? `Dispute Won $${(ev.saleAmountCents / 100).toFixed(0)}`
                : `Sale $${(ev.saleAmountCents / 100).toFixed(0)}`
      : ev.eventType === 'lead'
        ? 'Signup'
        : ev.qr === 1
          ? 'QR Scan'
          : 'Click';

  return <span className={`status-badge ${tone}`}>{label}</span>;
}

function formatLocation(ev: AnalyticsEventRecord): string {
  const parts = [ev.city?.trim(), ev.country?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : '—';
}

function formatDevice(ev: AnalyticsEventRecord, compact = false): string {
  const device = ev.device?.trim() || '';
  const os = ev.os?.trim() || '';
  if (device && os) {
    return compact ? `${device} (${os})` : `${device} · ${os}`;
  }
  return device || os || '—';
}

function renderSource(ev: AnalyticsEventRecord) {
  if (ev.qr === 1) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <QrCode size={13} /> QR Scan
      </span>
    );
  }
  if (ev.paymentProcessor === 'stripe') return 'Stripe';
  if (ev.referer === 'api-webhook') return 'Store checkout';
  if (ev.referer === '(direct)') return 'Direct click';
  return ev.referer;
}

export function EventsView({ events, embedded = false }: EventsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'click' | 'lead' | 'sale'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events
      .filter((e) => {
        if (typeFilter !== 'all' && e.eventType !== typeFilter) return false;
        if (q) {
          const hay = `${e.slug} ${e.country} ${e.city} ${e.device} ${e.browser} ${e.referer}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, 120);
  }, [events, search, typeFilter]);

  return (
    <>
      {!embedded && (
        <div className="page-header">
          <div style={{ minWidth: 0, flex: '1 1 260px' }}>
            <h1 className="page-title">Live Activity</h1>
            <p className="page-subtitle">Clicks, QR scans, signups, and sales across your links</p>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gap: 16 }}>
        <div className="toolbar-row">
          <div className="toolbar-filters">
            <div className="search-box">
              <Search size={16} />
              <input
                aria-label="Filter live activity"
                className="input"
                placeholder="Filter by link, city, or app…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="segmented" role="group" aria-label="Filter activity type" style={{ flex: '0 0 auto' }}>
              {([
                { id: 'all', label: 'All' },
                { id: 'click', label: 'Clicks' },
                { id: 'lead', label: 'Signups' },
                { id: 'sale', label: 'Sales' },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`seg-btn ${typeFilter === t.id ? 'active' : ''}`}
                  onClick={() => setTypeFilter(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Desktop Grouped Table */}
        <div className="desktop-only-table ledger-card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Activity</th>
                  <th>Short Link</th>
                  <th>Where</th>
                  <th>Device</th>
                  <th>Came From</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--ink-muted)' }}>
                      No activity recorded yet
                    </td>
                  </tr>
                ) : (
                  filtered.map((ev) => {
                    const location = formatLocation(ev);
                    const device = formatDevice(ev);
                    return (
                      <tr key={ev.id}>
                        <td>{renderEventBadge(ev)}</td>
                        <td style={{ fontWeight: 600 }}>/{ev.slug}</td>
                        <td style={location === '—' ? { color: 'var(--ink-muted)' } : undefined}>{location}</td>
                        <td style={device === '—' ? { color: 'var(--ink-muted)' } : undefined}>{device}</td>
                        <td>{renderSource(ev)}</td>
                        <td className="tabular" style={{ color: 'var(--ink-secondary)' }}>
                          {new Date(ev.timestamp).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Mobile Grouped Inset Activity List */}
        <div className="mobile-only-list ledger-card">
          {filtered.length === 0 ? (
            <div style={{ display: 'flex', justifyContent: 'center', color: 'var(--ink-muted)', padding: 28, fontSize: 13.5 }}>
              No activity recorded yet
            </div>
          ) : (
            filtered.slice(0, 60).map((ev, idx) => (
              <div
                key={ev.id}
                style={{
                  display: 'grid',
                  gap: 6,
                  padding: '13px 16px',
                  borderTop: idx === 0 ? 'none' : '1px solid var(--line)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {renderEventBadge(ev)}
                    <strong className="truncate" style={{ fontSize: 15 }}>
                      /{ev.slug}
                    </strong>
                  </div>
                  <span className="tabular" style={{ fontSize: 12.5, color: 'var(--ink-muted)', flexShrink: 0 }}>
                    {new Date(ev.timestamp).toLocaleDateString()}
                  </span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[
                    formatLocation(ev) !== '—' ? <span key="loc">{formatLocation(ev)}</span> : null,
                    formatDevice(ev, true) !== '—' ? <span key="dev">{formatDevice(ev, true)}</span> : null,
                    <span key="src">{renderSource(ev)}</span>,
                  ]
                    .filter(Boolean)
                    .flatMap((node, i) => (i === 0 ? [node] : [<span key={`sep-${i}`}>·</span>, node]))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
