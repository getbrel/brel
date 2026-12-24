import { useState } from 'react';
import { buildFunnel, formatCurrency, formatPct, type PeriodTotals } from '../analytics/insights.js';
import { formatDuration, type HeatmapResult, type TimeToPurchaseResult } from '../analytics/phase2.js';

interface FunnelTimingTabProps {
  totals: PeriodTotals;
  lag: TimeToPurchaseResult;
  heatmap: HeatmapResult;
}

export function FunnelTimingTab({ totals, lag, heatmap }: FunnelTimingTabProps) {
  const [selectedCell, setSelectedCell] = useState<{ dayIdx: number; slotIdx: number } | null>(null);
  const funnel = buildFunnel(totals);
  const topCount = funnel[0]?.count || 0;
  const maxLagCount = Math.max(...lag.buckets.map((b) => b.count), 0);

  const inspected =
    selectedCell !== null
      ? {
          day: heatmap.days[selectedCell.dayIdx]!,
          slot: heatmap.slotLabels[selectedCell.slotIdx]!,
          cell: heatmap.cells[selectedCell.dayIdx]![selectedCell.slotIdx]!,
        }
      : null;

  return (
    <div className="phase2-stack" id="funnel-timing-tab">
      {/* 1. Store-wide conversion funnel */}
      <section className="ledger-card phase2-card">
        <div className="phase2-head">
          <div>
            <strong>Click to paid order</strong>
            <span className="phase2-sub">Where shoppers keep going vs. drop off</span>
          </div>
        </div>
        {topCount === 0 && totals.allOrders === 0 ? (
          <p className="dd-empty">No clicks or orders in this date range yet.</p>
        ) : (
          <div className="dd-funnel">
            {funnel.map((step, idx) => {
              const width = topCount > 0 ? Math.max(step.count > 0 ? 3 : 0, Math.round((step.count / topCount) * 100)) : 0;
              return (
                <div key={step.label} className="dd-funnel-step">
                  <div className="dd-rate-label">
                    <span>{step.label}</span>
                    <span className="mono">
                      {step.count.toLocaleString()}
                      {idx > 0 && step.stepRate !== null && (
                        <span className="dd-muted"> · {formatPct(step.stepRate)} kept</span>
                      )}
                    </span>
                  </div>
                  <div className="phase2-track" aria-hidden="true">
                    <span
                      className={idx === 1 && funnel.length === 3 ? 'fill-amber' : 'fill-emerald'}
                      style={{ width: `${width}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="breakdown-grid" style={{ marginTop: 0 }}>
        {/* 2. Time to buy histogram */}
        <section className="ledger-card phase2-card" id="time-to-purchase-card">
          <div className="phase2-head">
            <div>
              <strong>Time to buy</strong>
              <span className="phase2-sub">How long people wait between tapping a link and paying</span>
            </div>
            {lag.medianSeconds !== null && (
              <span className="pill-yes mono">Median {formatDuration(lag.medianSeconds)}</span>
            )}
          </div>

          {lag.matchedOrders === 0 ? (
            <p className="dd-empty">
              No click-matched orders in this date range yet. Orders linked via discount code or returning buyers don&apos;t have a tap time.
            </p>
          ) : (
            <>
              <p className="lag-callout">
                Half of buyers purchase within <strong>{formatDuration(lag.medianSeconds ?? 0)}</strong> of tapping a link.
              </p>
              <div className="lag-list">
                {lag.buckets.map((b) => {
                  const width = maxLagCount > 0 && b.count > 0 ? Math.max(4, Math.round((b.count / maxLagCount) * 100)) : 0;
                  return (
                    <div key={b.key} className="lag-row">
                      <span className="lag-label">{b.label}</span>
                      <div className="phase2-track" aria-hidden="true">
                        <span className="fill-emerald" style={{ width: `${width}%` }} />
                      </div>
                      <span className="lag-val mono">
                        {b.sharePct}% <span className="dd-muted">({b.count})</span>
                      </span>
                    </div>
                  );
                })}
              </div>
              {lag.unmatchedOrders > 0 && (
                <p className="dd-hint">
                  Based on {lag.matchedOrders.toLocaleString()} click-matched{' '}
                  {lag.matchedOrders === 1 ? 'order' : 'orders'} ({lag.unmatchedOrders.toLocaleString()} matched by
                  discount code or returning buyer).
                </p>
              )}
            </>
          )}
        </section>

        {/* 3. Day × Hour local-time buying heatmap */}
        <section className="ledger-card phase2-card" id="buying-heatmap-card">
          <div className="phase2-head">
            <div>
              <strong>Best buying times</strong>
              <span className="phase2-sub">Paid orders in your local time</span>
            </div>
            {heatmap.peak && (
              <span className="pill-yes mono">
                Peak: {heatmap.peak.dayLabel} {heatmap.peak.slotLabel}
              </span>
            )}
          </div>

          {heatmap.totalOrders === 0 ? (
            <p className="dd-empty">No paid orders in this date range yet.</p>
          ) : (
            <>
              <div className="heatmap-grid" role="grid" aria-label="Paid orders by day and time">
                <span aria-hidden="true" />
                {heatmap.slots.map((slot) => (
                  <span key={slot} className="hm-col-head mono">
                    {slot}
                  </span>
                ))}
                {heatmap.days.map((day, dIdx) => (
                  <div key={day} className="hm-row" role="row">
                    <span className="hm-day">{day}</span>
                    {heatmap.cells[dIdx]!.map((cell, sIdx) => {
                      const active = selectedCell?.dayIdx === dIdx && selectedCell?.slotIdx === sIdx;
                      return (
                        <button
                          key={`${dIdx}-${sIdx}`}
                          type="button"
                          role="gridcell"
                          className={`hm-cell hm-${cell.intensity} ${active ? 'selected' : ''}`}
                          aria-label={`${day} ${heatmap.slotLabels[sIdx]}: ${cell.orders} orders, ${formatCurrency(cell.netCents)}`}
                          onClick={() => setSelectedCell({ dayIdx: dIdx, slotIdx: sIdx })}
                          onMouseEnter={() => setSelectedCell({ dayIdx: dIdx, slotIdx: sIdx })}
                        >
                          {cell.orders > 0 ? cell.orders : ''}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="hm-readout">
                {inspected ? (
                  <>
                    <strong>
                      {inspected.day} {inspected.slot}:
                    </strong>{' '}
                    <span className="mono">
                      {inspected.cell.orders.toLocaleString()} {inspected.cell.orders === 1 ? 'order' : 'orders'} ·{' '}
                      {formatCurrency(inspected.cell.netCents)}
                    </span>
                  </>
                ) : heatmap.peak ? (
                  <>
                    Most orders land on{' '}
                    <strong>
                      {heatmap.peak.dayLabel} {heatmap.peak.slotLabel}
                    </strong>{' '}
                    ({heatmap.peak.orders} {heatmap.peak.orders === 1 ? 'order' : 'orders'} ·{' '}
                    {formatCurrency(heatmap.peak.netCents)}). Tap a square to inspect.
                  </>
                ) : null}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
