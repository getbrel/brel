import { ArrowDown, ArrowUp, Plus, Search } from 'lucide-react';
import type { ShortLinkRecord } from '../api.js';
import {
  buyRate,
  filterAndSortLedger,
  formatCurrency,
  formatPct,
  leakReason,
  perClickCents,
  refundRate,
  type LedgerPreset,
  type LedgerSort,
  type LinkPerfRow,
} from '../analytics/insights.js';
import { computeRoi, formatRoas, formatSignedCurrency } from '../analytics/phase3.js';

interface LinksLedgerProps {
  rows: LinkPerfRow[];
  linkMap: Map<string, ShortLinkRecord>;
  overallPerClickCents: number | null;
  preset: LedgerPreset;
  onChangePreset: (p: LedgerPreset) => void;
  sort: LedgerSort;
  direction: 'asc' | 'desc';
  onChangeSort: (sort: LedgerSort, direction: 'asc' | 'desc') => void;
  search: string;
  onChangeSearch: (q: string) => void;
  selectedSlug: string | null;
  onOpen: (slug: string) => void;
  onCreateLink?: () => void;
  onOpenWalkthrough?: () => void;
}

const SORT_LABELS: Record<LedgerSort, string> = {
  net: 'Net sales',
  clicks: 'Clicks',
  buyRate: 'Buy rate',
  perClick: '$ / click',
  refundRate: 'Refunds',
  roas: 'ROAS',
};

const MAX_ROWS = 25;

function rateText(v: number | null): string {
  return v === null ? '—' : formatPct(v);
}

function moneyText(v: number | null): string {
  return v === null ? '—' : formatCurrency(v);
}

export function LinksLedger({
  rows,
  linkMap,
  overallPerClickCents,
  preset,
  onChangePreset,
  sort,
  direction,
  onChangeSort,
  search,
  onChangeSearch,
  selectedSlug,
  onOpen,
  onCreateLink,
  onOpenWalkthrough,
}: LinksLedgerProps) {
  const titleFor = (slug: string) => {
    const rec = linkMap.get(slug);
    return `${rec?.title ?? ''} ${rec?.url ?? ''}`;
  };
  const roasFor = (row: LinkPerfRow) => computeRoi(row.netCents, linkMap.get(row.slug)?.costCents).roas;
  const visible = filterAndSortLedger(rows, {
    preset,
    sort,
    direction,
    search,
    overallPerClickCents,
    titleFor,
    roasFor,
  });
  const leakingCount = rows.filter((r) => leakReason(r, overallPerClickCents)).length;
  const sellingCount = rows.filter((r) => r.orders > 0).length;

  function toggleSort(next: LedgerSort) {
    if (next === sort) onChangeSort(sort, direction === 'desc' ? 'asc' : 'desc');
    else onChangeSort(next, 'desc');
  }

  function sortHeader(k: LedgerSort) {
    const active = sort === k;
    return (
      <button
        type="button"
        role="columnheader"
        className={`ledger-sort ${active ? 'active' : ''}`}
        onClick={() => toggleSort(k)}
        aria-sort={active ? (direction === 'desc' ? 'descending' : 'ascending') : 'none'}
      >
        {SORT_LABELS[k]}
        {active && (direction === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </button>
    );
  }

  return (
    <section className="ledger-card" id="links-ledger">
      <div className="ledger-header ledger-toolbar">
        <div style={{ display: 'grid', gap: 2 }}>
          <strong style={{ fontSize: 13.5 }}>Your links</strong>
          <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Tap a link to see why it did well or poorly</span>
        </div>
        <label className="ledger-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="Find a link"
            aria-label="Find a link"
          />
        </label>
      </div>

      <div className="ledger-presets" role="group" aria-label="Show links">
        <button
          type="button"
          className={`preset-pill ${preset === 'all' ? 'active' : ''}`}
          onClick={() => onChangePreset('all')}
        >
          All links <span className="mono">{rows.length}</span>
        </button>
        <button
          type="button"
          className={`preset-pill ${preset === 'selling' ? 'active' : ''}`}
          onClick={() => onChangePreset('selling')}
        >
          Making sales <span className="mono">{sellingCount}</span>
        </button>
        <button
          type="button"
          id="ledger-preset-leaking"
          className={`preset-pill leak ${preset === 'leaking' ? 'active' : ''}`}
          onClick={() => onChangePreset('leaking')}
        >
          Leaking traffic <span className="mono">{leakingCount}</span>
        </button>
        <label className="ledger-sort-select">
          <span>Sort</span>
          <select
            className="select"
            value={`${sort}:${direction}`}
            onChange={(e) => {
              const [s, d] = e.target.value.split(':') as [LedgerSort, 'asc' | 'desc'];
              onChangeSort(s, d);
            }}
            aria-label="Sort links"
          >
            {(Object.keys(SORT_LABELS) as LedgerSort[]).map((k) => (
              <option key={`${k}-d`} value={`${k}:desc`}>
                {SORT_LABELS[k]} · high to low
              </option>
            ))}
            {(Object.keys(SORT_LABELS) as LedgerSort[]).map((k) => (
              <option key={`${k}-a`} value={`${k}:asc`}>
                {SORT_LABELS[k]} · low to high
              </option>
            ))}
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <div style={{ padding: 20, display: 'grid', gap: 10, justifyItems: 'start' }}>
          <span style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            No clicks or sales in this date range yet. Create a short link and connect your store to see which posts bring in orders.
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {onCreateLink && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onCreateLink}>
                <Plus size={14} /> New Link
              </button>
            )}
            {onOpenWalkthrough && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenWalkthrough}>
                Start Quick Setup
              </button>
            )}
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div style={{ padding: 20, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
          {preset === 'leaking'
            ? 'Nice — no busy links are missing sales right now.'
            : 'No links match what you typed.'}
        </div>
      ) : (
        <>
          <div className="ledger-table" role="table" aria-label="Link performance">
            <div className="ledger-table-row ledger-table-head" role="row">
              <span role="columnheader">Link</span>
              {sortHeader('clicks')}
              {sortHeader('buyRate')}
              {sortHeader('perClick')}
              {sortHeader('refundRate')}
              {sortHeader('net')}
            </div>
            {visible.slice(0, MAX_ROWS).map((row) => {
              const record = linkMap.get(row.slug);
              const leak = leakReason(row, overallPerClickCents);
              const roi = computeRoi(row.netCents, record?.costCents);
              return (
                <button
                  key={row.slug}
                  type="button"
                  role="row"
                  className={`ledger-table-row ${selectedSlug === row.slug ? 'selected' : ''}`}
                  onClick={() => onOpen(row.slug)}
                >
                  <span role="cell" style={{ minWidth: 0 }}>
                    <span className="mono truncate" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                      /{row.slug}
                      {leak && <span className="leak-dot" title="Leaking traffic" />}
                      {roi.roas !== null && <span className="roas-badge">{formatRoas(roi.roas)}</span>}
                    </span>
                    <span className="truncate" style={{ display: 'block', fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {record?.title || record?.url || 'Short link'}
                    </span>
                  </span>
                  <span role="cell" className="num">{row.clicks.toLocaleString()}</span>
                  <span role="cell" className="num">{rateText(buyRate(row))}</span>
                  <span role="cell" className={`num ${leak ? 'num-leak' : ''}`}>{moneyText(perClickCents(row))}</span>
                  <span role="cell" className="num">{rateText(refundRate(row))}</span>
                  <span role="cell" className="num-stack">
                    <span className="num num-strong">{formatCurrency(row.netCents)}</span>
                    {roi.profitCents !== null && (
                      <span className={`roi-profit mono ${roi.profitCents < 0 ? 'loss' : ''}`}>
                        {formatSignedCurrency(roi.profitCents)} profit
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="ledger-cards">
            {visible.slice(0, MAX_ROWS).map((row) => {
              const record = linkMap.get(row.slug);
              const leak = leakReason(row, overallPerClickCents);
              const roi = computeRoi(row.netCents, record?.costCents);
              return (
                <button
                  key={row.slug}
                  type="button"
                  className={`ledger-card-row ${selectedSlug === row.slug ? 'selected' : ''}`}
                  onClick={() => onOpen(row.slug)}
                >
                  <span className="ledger-card-top">
                    <span style={{ minWidth: 0 }}>
                      <span className="mono truncate" style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)' }}>
                        /{row.slug}
                        {leak && <span className="leak-dot" title="Leaking traffic" />}
                      </span>
                      <span className="truncate" style={{ display: 'block', fontSize: 12, color: 'var(--ink-secondary)' }}>
                        {record?.title || record?.url || 'Short link'}
                      </span>
                    </span>
                    <span style={{ textAlign: 'right' }}>
                      <span className="mono" style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--emerald-ink)' }}>
                        {formatCurrency(row.netCents)}
                      </span>
                      {roi.profitCents !== null && (
                        <span className={`roi-profit mono ${roi.profitCents < 0 ? 'loss' : ''}`}>
                          {formatSignedCurrency(roi.profitCents)} profit
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="ledger-card-metrics mono">
                    <span>{row.clicks.toLocaleString()} clicks</span>
                    <span>{rateText(buyRate(row))} bought</span>
                    <span className={leak ? 'num-leak' : ''}>{moneyText(perClickCents(row))}/click</span>
                    {roi.roas !== null && <span className="roas-inline">{formatRoas(roi.roas)} ROAS</span>}
                  </span>
                </button>
              );
            })}
          </div>
          {visible.length > MAX_ROWS && (
            <div style={{ padding: '10px 18px', fontSize: 12, color: 'var(--ink-muted)', borderTop: '1px solid var(--line)' }}>
              Showing top {MAX_ROWS} of {visible.length}. Use search to find others.
            </div>
          )}
        </>
      )}
    </section>
  );
}
