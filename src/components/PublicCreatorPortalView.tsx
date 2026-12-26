import { useEffect, useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import { fetchPublicCreatorPortal, type PartnerCommissionStatus, type PublicCreatorPortalPayload } from '../api.js';

interface PublicCreatorPortalViewProps {
  token: string;
}

function fmtUsd(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function statusPill(status: PartnerCommissionStatus): { label: string; cls: string } {
  if (status === 'cleared') return { label: 'Ready', cls: 'pill-yes' };
  if (status === 'paid') return { label: 'Paid', cls: 'pill-yes' };
  if (status === 'pending') return { label: 'Hold window', cls: 'pill-neutral' };
  if (status === 'held_fraud') return { label: 'Under review', cls: 'pill-amber' };
  return { label: 'Refunded', cls: 'pill-neutral' };
}

export function PublicCreatorPortalView({ token }: PublicCreatorPortalViewProps) {
  const [data, setData] = useState<PublicCreatorPortalPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetchPublicCreatorPortal(token)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Creator page not found.'))
      .finally(() => setLoading(false));
  }, [token]);

  async function copy(id: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {}
  }

  if (loading) {
    return (
      <div className="public-report-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <span style={{ color: 'var(--ink-muted)', fontSize: 13.5 }}>Loading creator portal...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="public-report-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="surface-card" style={{ maxWidth: 420, textAlign: 'center', display: 'grid', gap: 10 }}>
          <h1 className="serif" style={{ margin: 0, fontSize: 28 }}>Portal not found</h1>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            {error || 'This link may have been reset or mistyped.'}
          </p>
        </div>
      </div>
    );
  }

  const visibleCommissions = data.recentCommissions.filter((c) => c.status !== 'held_fraud');

  return (
    <div className="public-report-shell" id="creator-portal-page">
      <div className="public-report-container">
        <header
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
            flexWrap: 'wrap',
            paddingBottom: 14,
            borderBottom: '1px solid var(--line)',
          }}
        >
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <span className="app-mark" style={{ width: 40, height: 40, fontSize: 19, background: 'var(--emerald)' }}>
              {(data.partnerName || 'P').slice(0, 1).toUpperCase()}
            </span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 16 }}>{data.partnerName}</strong>
                <span className="pill-yes">
                  <ShieldCheck size={11} /> Hijack Protection On
                </span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                {data.brandName} · {data.handle} · {data.commissionLabel}
              </div>
            </div>
          </div>
          <span className="pill-neutral" style={{ fontSize: 12 }}>
            {data.holdDays}-day refund hold
          </span>
        </header>

        <div className="kpi-row-4">
          <div className="kpi-tile" id="portal-cleared-kpi">
            <div className="kpi-tile-label">Cleared to Pay</div>
            <div className="kpi-tile-val" style={{ color: 'var(--emerald-ink)' }}>
              {fmtUsd(data.totals.clearedCents)}
            </div>
          </div>
          <div className="kpi-tile">
            <div className="kpi-tile-label">Pending Hold</div>
            <div className="kpi-tile-val">{fmtUsd(data.totals.pendingCents)}</div>
          </div>
          <div className="kpi-tile">
            <div className="kpi-tile-label">Paid YTD</div>
            <div className="kpi-tile-val">{fmtUsd(data.totals.paidYtdCents)}</div>
          </div>
          <div className="kpi-tile">
            <div className="kpi-tile-label">Net Sales</div>
            <div className="kpi-tile-val">{fmtUsd(data.totals.netSalesCents)}</div>
          </div>
        </div>

        <section className="surface-card" style={{ display: 'grid', gap: 12 }}>
          <strong style={{ fontSize: 14 }}>Your link and backup code</strong>
          <div className="sandbox-preview" style={{ gap: 10 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 11, color: 'var(--ink-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Tracked Short Link
              </div>
              <code className="mono truncate" style={{ border: 'none', background: 'none', padding: 0, display: 'block', fontSize: 13 }}>
                {data.shortDisplay}
              </code>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy('link', data.shortUrl)}>
              {copiedId === 'link' ? <Check size={13} /> : <Copy size={13} />} Copy
            </button>
          </div>
          {data.promoCode && (
            <div className="sandbox-preview" style={{ gap: 10 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Backup Checkout Code
                </div>
                <strong className="mono" style={{ fontSize: 14 }}>{data.promoCode}</strong>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy('code', data.promoCode)}>
                {copiedId === 'code' ? <Check size={13} /> : <Copy size={13} />} Copy
              </button>
            </div>
          )}
          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            {data.totals.clicks.toLocaleString()} link clicks · {data.totals.orders.toLocaleString()} kept orders
          </div>
        </section>

        <section className="surface-card v2-table-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Recent Commissions</strong>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>No shopper personal data shown</span>
          </div>
          {visibleCommissions.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>No commissions recorded yet.</div>
          ) : (
            <>
              <table className="v2-ledger-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th className="num">Order Net</th>
                    <th className="num">Commission</th>
                    <th>Status</th>
                    <th>Clears</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCommissions.map((c) => {
                    const pill = statusPill(c.status);
                    return (
                      <tr key={c.id}>
                        <td className="mono">{c.date}</td>
                        <td className="num mono">{fmtUsd(c.netAmountCents)}</td>
                        <td className="num mono"><strong>{fmtUsd(c.commissionCents)}</strong></td>
                        <td><span className={pill.cls}>{pill.label}</span></td>
                        <td className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>{c.clearsAt}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="v2-mobile-cards">
                {visibleCommissions.map((c) => {
                  const pill = statusPill(c.status);
                  return (
                    <div key={c.id} className="v2-mobile-card" style={{ cursor: 'default' }}>
                      <div className="v2-mobile-card-top">
                        <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{c.date}</span>
                        <span className={pill.cls}>{pill.label}</span>
                      </div>
                      <div className="v2-mobile-metrics mono">
                        <div><span>Order Net</span>{fmtUsd(c.netAmountCents)}</div>
                        <div><span>Commission</span><strong>{fmtUsd(c.commissionCents)}</strong></div>
                        <div><span>Clears</span>{c.clearsAt}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        <footer
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            paddingTop: 10,
            borderTop: '1px solid var(--line)',
            fontSize: 12.5,
            color: 'var(--ink-muted)',
          }}
        >
          <span>Read-only partner view · Zero customer PII</span>
          <a
            id="portal-brel-ref"
            href="https://getbrel.com/?ref=portal"
            target="_blank"
            rel="noopener noreferrer"
            className="pill-neutral"
            style={{ textDecoration: 'none', fontWeight: 600, color: 'var(--ink)' }}
          >
            Tracked with Brel &rarr;
          </a>
        </footer>
      </div>
    </div>
  );
}
