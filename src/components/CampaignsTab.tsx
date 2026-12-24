import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { FolderRecord, ShortLinkRecord } from '../api.js';
import { buyRate, formatCurrency, formatPct, perClickCents } from '../analytics/insights.js';
import type { GroupBy, GroupRollupRow } from '../analytics/phase2.js';
import { computeRoi, effectiveGroupCostCents, formatRoas, formatSignedCurrency } from '../analytics/phase3.js';

interface CampaignsTabProps {
  groupBy: GroupBy;
  onChangeGroupBy: (g: GroupBy) => void;
  rows: GroupRollupRow[];
  folders: FolderRecord[];
  links: ShortLinkRecord[];
  totalNetCents: number;
  loading?: boolean;
  onSelectGroup: (groupBy: GroupBy, key: string) => void;
}

type GroupSort = 'net' | 'clicks' | 'buyRate' | 'perClick' | 'roas';

const GROUP_LABELS: Record<GroupBy, string> = {
  folder: 'Folders',
  tag: 'Tags',
  campaign: 'Campaigns',
};

const SORT_LABELS: Record<GroupSort, string> = {
  net: 'Net sales',
  clicks: 'Clicks',
  buyRate: 'Buy rate',
  perClick: '$ / click',
  roas: 'ROAS',
};

export function CampaignsTab({
  groupBy,
  onChangeGroupBy,
  rows,
  folders,
  links,
  totalNetCents,
  loading = false,
  onSelectGroup,
}: CampaignsTabProps) {
  const [sort, setSort] = useState<GroupSort>('net');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');

  const enriched = useMemo(
    () =>
      rows.map((r) => {
        const costInfo = effectiveGroupCostCents(groupBy, r.key, folders, links);
        const roi = computeRoi(r.netCents, costInfo.costCents);
        return { row: r, roi, costSource: costInfo.source };
      }),
    [rows, groupBy, folders, links],
  );

  const hasAnyFee = enriched.some((e) => e.roi.costCents !== null);

  const sorted = useMemo(() => {
    const val = (e: (typeof enriched)[number]) => {
      if (sort === 'clicks') return e.row.clicks;
      if (sort === 'buyRate') return buyRate(e.row) ?? -1;
      if (sort === 'perClick') return perClickCents(e.row) ?? -1;
      if (sort === 'roas') return e.roi.roas ?? -1;
      return e.row.netCents;
    };
    const mult = dir === 'asc' ? 1 : -1;
    return [...enriched].sort((a, b) => {
      const diff = val(a) - val(b);
      if (diff !== 0) return diff * mult;
      if (b.row.clicks !== a.row.clicks) return b.row.clicks - a.row.clicks;
      return a.row.label.localeCompare(b.row.label);
    });
  }, [enriched, sort, dir]);

  function toggleSort(next: GroupSort) {
    if (next === sort) setDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSort(next);
      setDir('desc');
    }
  }

  function sortHeader(k: GroupSort) {
    const active = sort === k;
    return (
      <button
        type="button"
        role="columnheader"
        className={`ledger-sort ${active ? 'active' : ''}`}
        onClick={() => toggleSort(k)}
        aria-sort={active ? (dir === 'desc' ? 'descending' : 'ascending') : 'none'}
      >
        {SORT_LABELS[k]}
        {active && (dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </button>
    );
  }

  const shareFor = (net: number) => (totalNetCents > 0 ? `${Math.round((net / totalNetCents) * 100)}%` : '—');
  const epcText = (r: GroupRollupRow) => {
    const epc = perClickCents(r);
    return epc === null ? '—' : formatCurrency(epc);
  };
  const rateText = (r: GroupRollupRow) => {
    const rate = buyRate(r);
    return rate === null ? '—' : formatPct(rate);
  };

  return (
    <section className="ledger-card" id="campaigns-tab-card">
      <div className="ledger-header ledger-toolbar">
        <div style={{ display: 'grid', gap: 2 }}>
          <strong style={{ fontSize: 13.5 }}>Campaigns &amp; folders</strong>
          <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
            Compare groups side by side — tap any row to view its links
          </span>
        </div>

        <div className="group-seg" role="group" aria-label="Group by">
          {(Object.keys(GROUP_LABELS) as GroupBy[]).map((g) => (
            <button
              key={g}
              type="button"
              id={`group-by-${g}`}
              className={`preset-pill ${groupBy === g ? 'active' : ''}`}
              onClick={() => onChangeGroupBy(g)}
            >
              {GROUP_LABELS[g]}
            </button>
          ))}
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div style={{ padding: 20, fontSize: 13, color: 'var(--ink-muted)' }}>Loading groups…</div>
      ) : sorted.length === 0 ? (
        <div style={{ padding: 20, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
          No activity in this date range yet. Organize links into folders, tags, or campaigns to compare performance here.
        </div>
      ) : (
        <>
          <div className="group-table" role="table" aria-label={`${GROUP_LABELS[groupBy]} performance`}>
            <div className="group-table-row ledger-table-head" role="row">
              <span role="columnheader">{groupBy === 'folder' ? 'Folder' : groupBy === 'tag' ? 'Tag' : 'Campaign'}</span>
              {sortHeader('clicks')}
              {sortHeader('buyRate')}
              {sortHeader('perClick')}
              {hasAnyFee ? sortHeader('roas') : <span role="columnheader" style={{ textAlign: 'right' }}>Share</span>}
              {sortHeader('net')}
            </div>
            {sorted.map(({ row: r, roi }) => (
              <button
                key={r.key}
                type="button"
                role="row"
                className="group-table-row"
                onClick={() => onSelectGroup(groupBy, r.key)}
              >
                <span role="cell" style={{ minWidth: 0 }}>
                  <span className="group-name truncate">
                    {r.color && (
                      <span className="group-tag-dot" style={{ background: r.color }} aria-hidden="true" />
                    )}
                    {r.label}
                  </span>
                  <span className="group-meta">
                    {r.linkCount} {r.linkCount === 1 ? 'link' : 'links'} · {r.orders.toLocaleString()}{' '}
                    {r.orders === 1 ? 'order' : 'orders'}
                    {!hasAnyFee ? '' : ` · ${shareFor(r.netCents)} share`}
                  </span>
                </span>
                <span role="cell" className="num">{r.clicks.toLocaleString()}</span>
                <span role="cell" className="num">{rateText(r)}</span>
                <span role="cell" className="num">{epcText(r)}</span>
                {hasAnyFee ? (
                  <span role="cell" className="num">
                    {roi.roas !== null ? (
                      <span className="roas-badge">{formatRoas(roi.roas)}</span>
                    ) : (
                      '—'
                    )}
                  </span>
                ) : (
                  <span role="cell" className="num">{shareFor(r.netCents)}</span>
                )}
                <span role="cell" className="num-stack">
                  <span className="num num-strong">{formatCurrency(r.netCents)}</span>
                  {roi.profitCents !== null && (
                    <span className={`roi-profit mono ${roi.profitCents < 0 ? 'loss' : ''}`}>
                      {formatSignedCurrency(roi.profitCents)} profit
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>

          <div className="ledger-cards">
            {sorted.map(({ row: r, roi }) => (
              <button
                key={r.key}
                type="button"
                className="ledger-card-row"
                onClick={() => onSelectGroup(groupBy, r.key)}
              >
                <span className="ledger-card-top">
                  <span style={{ minWidth: 0 }}>
                    <span className="group-name truncate">
                      {r.color && (
                        <span className="group-tag-dot" style={{ background: r.color }} aria-hidden="true" />
                      )}
                      {r.label}
                    </span>
                    <span className="group-meta">
                      {r.linkCount} {r.linkCount === 1 ? 'link' : 'links'} · {r.orders.toLocaleString()}{' '}
                      {r.orders === 1 ? 'order' : 'orders'}
                    </span>
                  </span>
                  <span style={{ textAlign: 'right' }}>
                    <span className="mono" style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--emerald-ink)' }}>
                      {formatCurrency(r.netCents)}
                    </span>
                    {roi.profitCents !== null && (
                      <span className={`roi-profit mono ${roi.profitCents < 0 ? 'loss' : ''}`}>
                        {formatSignedCurrency(roi.profitCents)} profit
                      </span>
                    )}
                  </span>
                </span>
                <span className="ledger-card-metrics mono">
                  <span>{r.clicks.toLocaleString()} clicks</span>
                  <span>{rateText(r)} bought</span>
                  <span>{epcText(r)}/click</span>
                  {roi.roas !== null ? (
                    <span className="roas-inline">{formatRoas(roi.roas)} ROAS</span>
                  ) : (
                    <span>{shareFor(r.netCents)} share</span>
                  )}
                </span>
              </button>
            ))}
          </div>
          {groupBy === 'tag' && (
            <p style={{ margin: 0, padding: '10px 18px', fontSize: 11.5, color: 'var(--ink-muted)', borderTop: '1px solid var(--line)' }}>
              Links with more than one tag count under each tag they belong to.
            </p>
          )}
        </>
      )}
    </section>
  );
}
