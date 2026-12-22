import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import {
  fetchAbTestStats,
  pickAbWinner,
  updateLink,
  type AbTestStatsResponse,
  type ShortLinkRecord,
} from '../api.js';

interface SplitTestModalProps {
  open: boolean;
  link: ShortLinkRecord | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onToast: (msg: string) => void;
}

function fmtUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function SplitTestModal({ open, link, onClose, onChanged, onToast }: SplitTestModalProps) {
  const [stats, setStats] = useState<AbTestStatsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [labelA, setLabelA] = useState('Page A');
  const [urlA, setUrlA] = useState('');
  const [labelB, setLabelB] = useState('Page B');
  const [urlB, setUrlB] = useState('');
  const [splitRatio, setSplitRatio] = useState<'50/50' | '70/30' | '80/20'>('50/50');

  const loadStats = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const res = await fetchAbTestStats(id);
      setStats(res);
    } catch {
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !link) return;
    setLabelA(link.testVariants[0]?.label || 'Page A');
    setUrlA(link.testVariants[0]?.url || link.url);
    setLabelB(link.testVariants[1]?.label || 'Page B');
    setUrlB(link.testVariants[1]?.url || '');
    void loadStats(link.id);
  }, [open, link, loadStats]);

  if (!open || !link) return null;

  async function handleStartTest(e: FormEvent) {
    e.preventDefault();
    if (!link || !urlA.trim() || !urlB.trim()) return;
    const [pctA, pctB] = splitRatio === '70/30' ? [70, 30] : splitRatio === '80/20' ? [80, 20] : [50, 50];
    setBusy(true);
    try {
      await updateLink(link.id, {
        testVariants: [
          { label: labelA.trim() || 'Page A', url: urlA.trim(), percentage: pctA },
          { label: labelB.trim() || 'Page B', url: urlB.trim(), percentage: pctB },
        ],
      });
      await Promise.all([loadStats(link.id), onChanged()]);
      onToast(`Split test started (${splitRatio})`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not start split test');
    } finally {
      setBusy(false);
    }
  }

  async function handlePickWinner(idx: number, label: string) {
    if (!link) return;
    setBusy(true);
    try {
      await pickAbWinner(link.id, { winnerIndex: idx });
      await Promise.all([loadStats(link.id), onChanged()]);
      onToast(`Locked ${label} as winner (100% traffic)`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not lock winner');
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    if (!link) return;
    setBusy(true);
    try {
      await pickAbWinner(link.id, { reset: true });
      await Promise.all([loadStats(link.id), onChanged()]);
      onToast('Ready to start a new split test');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not reset test');
    } finally {
      setBusy(false);
    }
  }

  const mode = stats?.status ?? 'none';

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Split test"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet modal-sheet-lg" style={{ maxWidth: 680 }}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="modal-header">
          <div>
            <div className="eyebrow" style={{ marginBottom: 2 }}>Split Test · /{link.key}</div>
            <h2 className="modal-title">Test two pages, keep the winner</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          {loading && !stats ? (
            <div style={{ color: 'var(--ink-muted)', fontSize: 13.5 }}>Loading test results…</div>
          ) : mode === 'none' ? (
            <form className="surface-card" style={{ display: 'grid', gap: 14 }} onSubmit={handleStartTest}>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                Share one short link across two pages. We automatically measure which page earns more per click.
              </p>
              <div className="form-2col">
                <div className="surface-card-tight" style={{ display: 'grid', gap: 8 }}>
                  <span className="pill-neutral" style={{ justifySelf: 'start' }}>Page A</span>
                  <input className="input" value={labelA} onChange={(e) => setLabelA(e.target.value)} placeholder="Single Kit" />
                  <input
                    id="ab-url-a-input"
                    className="input"
                    required
                    value={urlA}
                    onChange={(e) => setUrlA(e.target.value)}
                    placeholder="https://yourstore.com/products/option-a"
                  />
                </div>
                <div className="surface-card-tight" style={{ display: 'grid', gap: 8 }}>
                  <span className="pill-neutral" style={{ justifySelf: 'start' }}>Page B</span>
                  <input className="input" value={labelB} onChange={(e) => setLabelB(e.target.value)} placeholder="Starter Bundle" />
                  <input
                    id="ab-url-b-input"
                    className="input"
                    required
                    value={urlB}
                    onChange={(e) => setUrlB(e.target.value)}
                    placeholder="https://yourstore.com/products/option-b"
                  />
                </div>
              </div>
              <div className="field-group">
                <span className="field-label">Traffic split</span>
                <div className="segmented" style={{ alignSelf: 'start' }}>
                  {(['50/50', '70/30', '80/20'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`seg-btn ${splitRatio === r ? 'active' : ''}`}
                      onClick={() => setSplitRatio(r)}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              <div className="alert-emerald">
                Same visitor always sees the same page if they refresh — so your test results stay fair.
              </div>
              <button id="ab-start-btn" type="submit" className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy}>
                {busy ? 'Starting…' : 'Start Split Test'}
              </button>
            </form>
          ) : mode === 'running' && stats ? (
            <div style={{ display: 'grid', gap: 14 }}>
              {stats.earlyData ? (
                <div className="alert-amber">
                  <span>
                    <strong>Too early to call a winner:</strong> {stats.totalClicks} of {stats.minRecommendedClicks} recommended clicks recorded so far. Let this run a bit longer.
                  </span>
                </div>
              ) : (
                <div className="alert-emerald">
                  <strong>Clear leader detected.</strong>{' '}
                  {stats.extraSalesCents > 0
                    ? `Top page is ahead by ${fmtUsd(stats.extraSalesCents)} in verified sales.`
                    : 'Ready to send all traffic to your winning page.'}
                </div>
              )}

              <div className="form-2col">
                {stats.variants.map((v) => {
                  const isLeading = stats.leadingIndex === v.index && !stats.earlyData;
                  return (
                    <div key={v.index} className={`variant-card ${isLeading ? 'leading' : ''}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong className="truncate" style={{ fontSize: 14.5 }}>{v.label}</strong>
                        <span className={isLeading ? 'pill-yes' : 'pill-neutral'}>
                          {isLeading ? `Leading · ${v.percentage}%` : `${v.percentage}%`}
                        </span>
                      </div>
                      <div className="truncate" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{v.url}</div>
                      <div className="serif" style={{ fontSize: 38, lineHeight: 1, color: isLeading ? 'var(--emerald-ink)' : 'var(--ink)' }}>
                        {fmtUsd(v.epcCents)}{' '}
                        <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>/ click</span>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {v.clicks} clicks · {v.orders} orders · {fmtUsd(v.saleAmountCents)} sales
                      </div>
                      <button
                        id={`ab-pick-winner-${v.index}`}
                        type="button"
                        className={`btn btn-sm ${isLeading || v.index === 1 ? 'btn-primary' : 'btn-secondary'}`}
                        disabled={busy}
                        onClick={() => void handlePickWinner(v.index, v.label)}
                      >
                        Pick {v.label} as Winner
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : stats ? (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="pill-yes">Winner Locked · 100%</span>
                <strong style={{ fontSize: 16 }}>
                  {stats.variants.find((v) => v.index === stats.winnerIndex)?.label || 'Winning Page'}
                </strong>
              </div>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                Every click on <code>/{link.key}</code> now goes straight to the winning page. Past test results stay saved below.
              </p>
              <div className="form-2col">
                {stats.variants.map((v) => {
                  const won = v.index === stats.winnerIndex;
                  return (
                    <div
                      key={v.index}
                      className="surface-card-tight"
                      style={
                        won
                          ? { background: 'var(--emerald-bg)', borderColor: 'var(--emerald-line)' }
                          : { opacity: 0.72 }
                      }
                    >
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: won ? 'var(--emerald-ink)' : 'var(--ink-muted)' }}>
                        {won ? 'WINNER · 100% TRAFFIC' : 'ARCHIVED · 0% TRAFFIC'}
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                        {v.label} — {fmtUsd(v.epcCents)} / click
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        {v.clicks} clicks · {v.orders} orders · {fmtUsd(v.saleAmountCents)} sales
                      </div>
                    </div>
                  );
                })}
              </div>
              <button id="ab-reset-btn" type="button" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} disabled={busy} onClick={() => void handleReset()}>
                Start New Test
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
