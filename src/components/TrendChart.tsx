import { useCallback, useState } from 'react';
import { X } from 'lucide-react';
import { formatCurrency } from '../analytics/insights.js';
import type { AlignedSeriesPoint } from '../analytics/phase2.js';
import type { IntervalKey, MetricTab, OverviewTotals } from '../duckdb/engine.js';

interface TrendChartProps {
  metric: MetricTab;
  onChangeMetric: (m: MetricTab) => void;
  totals: OverviewTotals;
  alignedSeries: AlignedSeriesPoint[];
  hasPriorData: boolean;
  compareEnabled: boolean;
  onToggleCompare: () => void;
  compareLabel: string;
  interval: IntervalKey;
}

function niceCeiling(rawMax: number): number {
  if (rawMax <= 4) return 4;
  const roughStep = rawMax / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceStep = norm <= 1 ? 1 * mag : norm <= 2 ? 2 * mag : norm <= 5 ? 5 * mag : 10 * mag;
  return Math.max(4, Math.ceil(rawMax / niceStep) * niceStep);
}

function formatChartDate(bucket: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(bucket)) {
    const [, m, d] = bucket.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[(m ?? 1) - 1] ?? m} ${d}`;
  }
  if (bucket.endsWith(':00') && bucket.length >= 16) return bucket.slice(11, 16);
  return bucket;
}

function formatAxisVal(metric: MetricTab, val: number): string {
  if (metric === 'sales') {
    const dollars = Math.round(val / 100);
    return dollars >= 1000 ? `$${(dollars / 1000).toFixed(dollars % 1000 === 0 ? 0 : 1)}k` : `$${dollars}`;
  }
  return val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : String(Math.round(val));
}

function formatPointVal(metric: MetricTab, val: number): string {
  return metric === 'sales' ? formatCurrency(val) : val.toLocaleString('en-US');
}

export function TrendChart({
  metric,
  onChangeMetric,
  totals,
  alignedSeries,
  hasPriorData,
  compareEnabled,
  onToggleCompare,
  compareLabel,
  interval,
}: TrendChartProps) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [pinnedByTouch, setPinnedByTouch] = useState(false);

  const canCompare = interval !== 'all' && interval !== '1h';
  const showPrior = canCompare && compareEnabled && hasPriorData;

  const chartW = 560;
  const chartH = 152;
  const padTop = 18;
  const padBottom = 22;
  const usableH = chartH - padTop - padBottom;

  const curVals = alignedSeries.map((pt) =>
    metric === 'sales' ? pt.saleAmountCents : metric === 'clicks' ? pt.clicks : pt.leads,
  );
  const priorVals = alignedSeries.map((pt) =>
    metric === 'sales' ? pt.priorSaleAmountCents : metric === 'clicks' ? pt.priorClicks : pt.priorLeads,
  );

  const rawMax = showPrior ? Math.max(...curVals, ...priorVals, 1) : Math.max(...curVals, 1);
  const ceil = niceCeiling(rawMax);
  const stepX = alignedSeries.length > 1 ? chartW / (alignedSeries.length - 1) : chartW;

  const coords = alignedSeries.map((pt, idx) => {
    const v = curVals[idx] ?? 0;
    const pv = priorVals[idx] ?? 0;
    return {
      x: idx * stepX,
      y: padTop + usableH - (v / ceil) * usableH,
      py: padTop + usableH - (pv / ceil) * usableH,
      v,
      pv,
      bucket: pt.bucket,
      priorBucket: pt.priorBucket,
    };
  });

  const linePath =
    coords.length > 1
      ? coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
      : coords.length === 1
        ? `M 0 ${coords[0]!.y.toFixed(1)} L ${chartW} ${coords[0]!.y.toFixed(1)}`
        : `M 0 ${padTop + usableH} L ${chartW} ${padTop + usableH}`;

  const priorPath =
    showPrior && coords.length > 1
      ? coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.py.toFixed(1)}`).join(' ')
      : '';

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padTop + usableH).toFixed(1)} L 0 ${(padTop + usableH).toFixed(1)} Z`
      : '';

  const lastCoord = coords[coords.length - 1];
  const midCoord = coords[Math.floor(coords.length / 2)];
  const active = activeIdx !== null ? coords[activeIdx] ?? null : null;

  const pickIndexFromClientX = useCallback(
    (svg: SVGSVGElement, clientX: number) => {
      if (coords.length === 0) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0) return;
      const relX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const idx = Math.round(relX * (coords.length - 1));
      setActiveIdx(idx);
    },
    [coords.length],
  );

  return (
    <section className="surface-card" id="trend-chart-card" style={{ marginBottom: 18 }}>
      <div className="trend-top">
        <div className="metric-tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button
            type="button"
            className={`metric-tab ${metric === 'sales' ? 'active' : ''}`}
            onClick={() => onChangeMetric('sales')}
          >
            Sales ($)
          </button>
          <button
            type="button"
            className={`metric-tab ${metric === 'clicks' ? 'active' : ''}`}
            onClick={() => onChangeMetric('clicks')}
          >
            Clicks ({totals.clicks.toLocaleString()})
          </button>
          <button
            type="button"
            className={`metric-tab ${metric === 'leads' ? 'active' : ''}`}
            onClick={() => onChangeMetric('leads')}
          >
            Signups ({totals.leads.toLocaleString()})
          </button>
        </div>

        {canCompare && (
          <button
            type="button"
            id="trend-compare-toggle"
            className={`compare-pill ${compareEnabled ? 'active' : ''}`}
            onClick={onToggleCompare}
            aria-pressed={compareEnabled}
          >
            <span className="compare-dash" aria-hidden="true" />
            Compare prior
          </button>
        )}
      </div>

      {/* Pinned readout bar above the SVG so a thumb never covers numbers on mobile */}
      <div className="trend-readout" id="trend-readout" aria-live="polite">
        {active ? (
          <div className="trend-readout-active">
            <span className="trend-readout-item">
              <span className="legend-dot legend-cur" aria-hidden="true" />
              <span className="mono">{formatChartDate(active.bucket)}</span>
              <strong className="mono">{formatPointVal(metric, active.v)}</strong>
            </span>
            {showPrior && active.priorBucket && (
              <span className="trend-readout-item trend-readout-prior">
                <span className="legend-dot legend-prior" aria-hidden="true" />
                <span className="mono">{formatChartDate(active.priorBucket)}</span>
                <span className="mono">{formatPointVal(metric, active.pv)}</span>
              </span>
            )}
            {pinnedByTouch && (
              <button
                type="button"
                className="trend-readout-clear"
                aria-label="Clear selected date"
                onClick={() => {
                  setActiveIdx(null);
                  setPinnedByTouch(false);
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        ) : (
          <div className="trend-legend">
            <span className="trend-legend-item">
              <span className="legend-dot legend-cur" aria-hidden="true" />
              Current period
            </span>
            {showPrior ? (
              <span className="trend-legend-item">
                <span className="legend-dot legend-prior" aria-hidden="true" />
                Prior period ({compareLabel.replace(/^vs /, '')})
              </span>
            ) : canCompare && compareEnabled && !hasPriorData ? (
              <span className="trend-legend-muted">No earlier period data yet to compare.</span>
            ) : null}
          </div>
        )}
      </div>

      <div
        className="chart-wrap"
        onMouseLeave={() => {
          if (!pinnedByTouch) setActiveIdx(null);
        }}
      >
        <svg
          id="trend-chart-svg"
          viewBox={`0 0 ${chartW} ${chartH}`}
          className="trend-svg"
          role="img"
          aria-label={showPrior ? 'Trend chart comparing current and prior periods' : 'Sales trend chart'}
          onMouseMove={(e) => {
            setPinnedByTouch(false);
            pickIndexFromClientX(e.currentTarget, e.clientX);
          }}
          onTouchStart={(e) => {
            const touch = e.touches[0];
            if (!touch) return;
            setPinnedByTouch(true);
            pickIndexFromClientX(e.currentTarget, touch.clientX);
          }}
          onTouchMove={(e) => {
            const touch = e.touches[0];
            if (!touch) return;
            setPinnedByTouch(true);
            pickIndexFromClientX(e.currentTarget, touch.clientX);
          }}
        >
          <defs>
            <linearGradient id="editorialEmeraldWash" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0F5132" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#0F5132" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" y1={padTop} x2={chartW} y2={padTop} stroke="#E6E4DD" strokeDasharray="3 3" />
          <line
            x1="0"
            y1={padTop + usableH / 2}
            x2={chartW}
            y2={padTop + usableH / 2}
            stroke="#E6E4DD"
            strokeDasharray="3 3"
          />
          <line
            x1="0"
            y1={padTop + usableH}
            x2={chartW}
            y2={padTop + usableH}
            stroke="#E6E4DD"
          />
          {areaPath && <path d={areaPath} fill="url(#editorialEmeraldWash)" />}
          {priorPath && (
            <path
              id="trend-prior-line"
              d={priorPath}
              fill="none"
              stroke="#9C9588"
              strokeWidth="1.6"
              strokeDasharray="5 4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          <path
            id="trend-current-line"
            d={linePath}
            fill="none"
            stroke="#0F5132"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {lastCoord && !active && (
            <>
              <circle cx={lastCoord.x} cy={lastCoord.y} r="6.5" fill="#0F5132" fillOpacity="0.14" />
              <circle cx={lastCoord.x} cy={lastCoord.y} r="3.2" fill="#0F5132" stroke="#FFFFFF" strokeWidth="1.5" />
            </>
          )}
          {active && (
            <>
              <line
                x1={active.x}
                y1={padTop}
                x2={active.x}
                y2={padTop + usableH}
                stroke="#D4D1C7"
                strokeWidth="1"
              />
              {showPrior && (
                <circle cx={active.x} cy={active.py} r="3.5" fill="#9C9588" stroke="#FFFFFF" strokeWidth="1.5" />
              )}
              <circle cx={active.x} cy={active.y} r="4.2" fill="#0F5132" stroke="#FFFFFF" strokeWidth="1.6" />
            </>
          )}
          <text x="0" y={padTop - 5} fill="#8A877E" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            {formatAxisVal(metric, ceil)}
          </text>
          <text x="0" y={padTop + usableH / 2 - 5} fill="#8A877E" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            {formatAxisVal(metric, ceil / 2)}
          </text>
          {coords[0] && (
            <text x="0" y={chartH - 3} fill="#8A877E" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              {formatChartDate(coords[0].bucket)}
            </text>
          )}
          {midCoord && coords.length > 2 && (
            <text
              x={midCoord.x}
              y={chartH - 3}
              textAnchor="middle"
              fill="#8A877E"
              fontSize="10.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {formatChartDate(midCoord.bucket)}
            </text>
          )}
          {lastCoord && coords.length > 1 && (
            <text
              x={chartW}
              y={chartH - 3}
              textAnchor="end"
              fill="#8A877E"
              fontSize="10.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {formatChartDate(lastCoord.bucket)}
            </text>
          )}
        </svg>
      </div>
    </section>
  );
}
