import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { fetchPublicReport, unlockPublicReport, type PublicSponsorReportPayload } from '../api.js';

interface PublicSponsorReportViewProps {
  token: string;
}

const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  CA: 'Canada',
  GB: 'United Kingdom',
  DE: 'Germany',
  JP: 'Japan',
  FR: 'France',
  AU: 'Australia',
  SG: 'Singapore',
  NL: 'Netherlands',
};

function fmtUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PublicSponsorReportView({ token }: PublicSponsorReportViewProps) {
  const [interval, setInterval] = useState<'7d' | '30d' | 'all'>('30d');
  const [data, setData] = useState<PublicSponsorReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [passcode, setPasscode] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const load = useCallback(async (iv: '7d' | '30d' | 'all') => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPublicReport(token, iv);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report not found.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load(interval);
  }, [interval, load]);

  async function handleUnlock(e: FormEvent) {
    e.preventDefault();
    if (!passcode.trim()) return;
    setUnlockError(null);
    setUnlocking(true);
    try {
      const unlocked = await unlockPublicReport(token, passcode.trim(), interval);
      setData(unlocked);
      setPasscode('');
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Incorrect passcode.');
    } finally {
      setUnlocking(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="public-report-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <span style={{ color: 'var(--ink-muted)', fontSize: 13.5 }}>Loading report…</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="public-report-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="surface-card" style={{ maxWidth: 420, textAlign: 'center', display: 'grid', gap: 10 }}>
          <h1 className="serif" style={{ margin: 0, fontSize: 30 }}>Report not found</h1>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            {error || 'This link may have been removed or mistyped.'}
          </p>
          <a href="/" className="btn btn-secondary btn-sm" style={{ justifySelf: 'center', textDecoration: 'none' }}>
            Go to Brel
          </a>
        </div>
      </div>
    );
  }

  if (data.disabled) {
    return (
      <div className="public-report-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="surface-card" style={{ maxWidth: 420, textAlign: 'center', display: 'grid', gap: 10 }}>
          <span className="pill-neutral" style={{ justifySelf: 'center' }}>Report Paused</span>
          <h1 className="serif" style={{ margin: 0, fontSize: 30 }}>This report link is turned off</h1>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            Ask the creator to turn the live report link back on in Brel.
          </p>
        </div>
      </div>
    );
  }

  if (data.locked) {
    const initial = (data.brandName || data.slug || 'L').slice(0, 1).toUpperCase();
    return (
      <div className="public-report-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <form
          className="surface-card"
          style={{ maxWidth: 390, width: '100%', display: 'grid', gap: 14, textAlign: 'center' }}
          onSubmit={handleUnlock}
        >
          <span className="app-mark" style={{ margin: '0 auto', background: 'var(--emerald)' }}>
            {initial}
          </span>
          <div>
            <h1 style={{ margin: '0 0 4px', fontSize: 19, fontWeight: 700 }}>{data.brandName || 'Private Report'}</h1>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
              Enter passcode to view <strong>{data.campaignTitle || data.slug}</strong> stats.
            </p>
          </div>
          {unlockError && (
            <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger-ink)', fontWeight: 600 }}>
              {unlockError}
            </div>
          )}
          <input
            id="public-report-passcode-input"
            className="input mono"
            type="password"
            style={{ textAlign: 'center' }}
            placeholder="Passcode"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            required
            autoFocus
          />
          <button id="public-report-unlock-btn" type="submit" className="btn btn-primary btn-full" disabled={unlocking}>
            {unlocking ? 'Checking…' : 'Unlock Report'}
          </button>
        </form>
      </div>
    );
  }

  const brand = data.brandName || 'Campaign Report';
  const brandInitial = brand.slice(0, 1).toUpperCase();
  const series = data.series ?? [];
  const metricValues = series.map((s) => (data.showSales ? s.salesCents : s.clicks));
  const maxVal = Math.max(...metricValues, 1);
  const points =
    series.length > 1
      ? series
          .map((s, idx) => {
            const x = (idx / (series.length - 1)) * 460;
            const val = data.showSales ? s.salesCents : s.clicks;
            const y = 98 - (val / maxVal) * 76;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,96 460,96`;
  const areaPoints = `0,108 ${points} 460,108`;
  const countries = data.topCountries ?? [];
  const maxCountry = Math.max(...countries.map((c) => c.clicks), 1);

  return (
    <div className="public-report-shell">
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
            <span className="app-mark" style={{ width: 40, height: 40, fontSize: 20, background: 'var(--emerald)' }}>
              {brandInitial}
            </span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 16 }}>{brand}</strong>
                <span className="pill-yes">
                  <ShieldCheck size={11} /> Verified by Brel
                </span>
              </div>
              <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                {data.campaignTitle || data.slug}
              </div>
            </div>
          </div>

          <div className="segmented" role="group" aria-label="Date range">
            {([
              ['7d', '7 days'],
              ['30d', '30 days'],
              ['all', 'All time'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`seg-btn ${interval === val ? 'active' : ''}`}
                onClick={() => setInterval(val)}
              >
                {label}
              </button>
            ))}
          </div>
        </header>

        <div className="kpi-row-4">
          {data.showClicks && (
            <div className="kpi-tile" id="public-report-clicks-kpi">
              <div className="kpi-tile-label">Link clicks</div>
              <div className="kpi-tile-val">{(data.totals?.clicks ?? 0).toLocaleString()}</div>
            </div>
          )}
          {data.showSales && (
            <div className="kpi-tile" id="public-report-sales-kpi">
              <div className="kpi-tile-label">Verified sales</div>
              <div className="kpi-tile-val" style={{ color: 'var(--emerald-ink)' }}>
                {fmtUsd(data.totals?.salesCents ?? 0)}
              </div>
            </div>
          )}
          {data.showOrders && (
            <>
              <div className="kpi-tile" id="public-report-orders-kpi">
                <div className="kpi-tile-label">Orders</div>
                <div className="kpi-tile-val">{(data.totals?.orders ?? 0).toLocaleString()}</div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-tile-label">Conversion</div>
                <div className="kpi-tile-val">{data.totals?.conversionPct ?? 0}%</div>
              </div>
            </>
          )}
        </div>

        <section className="surface-card" style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 13.5 }}>Daily performance trend</strong>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Read-only live view</span>
          </div>
          <svg viewBox="0 0 460 112" style={{ width: '100%', height: 120, display: 'block' }} aria-label="Performance trend">
            <polygon points={areaPoints} fill="#0F5132" fillOpacity="0.11" />
            <polyline points={points} fill="none" stroke="#0F5132" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </section>

        {data.showClicks && (
          <section className="ledger-card">
            <div className="ledger-header">
              <strong style={{ fontSize: 13.5 }}>Top Countries</strong>
            </div>
            {countries.length === 0 ? (
              <div style={{ padding: 16, fontSize: 13, color: 'var(--ink-muted)' }}>No clicks recorded in this range yet.</div>
            ) : (
              countries.map((c) => {
                const pct = Math.max(5, Math.round((c.clicks / maxCountry) * 86));
                return (
                  <div key={c.country} className="bar-row">
                    <span className="bar-fill" style={{ width: `${pct}%`, background: 'rgba(15, 81, 50, 0.12)' }} />
                    <span className="bar-row-content">{COUNTRY_NAMES[c.country] || c.country}</span>
                    <span className="bar-row-val">{c.clicks.toLocaleString()}</span>
                  </div>
                );
              })
            )}
          </section>
        )}

        <footer
          style={{
            paddingTop: 12,
            borderTop: '1px solid var(--line)',
            fontSize: 12.5,
            color: 'var(--ink-muted)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span>
            Powered by{' '}
            <a href="/" style={{ color: 'var(--ink)', fontWeight: 600, textDecoration: 'none' }}>
              Brel
            </a>{' '}
            — Every link, tied to revenue &rarr;
          </span>
        </footer>
      </div>
    </div>
  );
}
