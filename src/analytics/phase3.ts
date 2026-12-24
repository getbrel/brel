/**
 * Pure, deterministic helpers for Analytics Phase 3:
 * - Optional creator/promo fee -> ROAS & Net Profit
 * - New vs. Repeat buyer cohorts & Link LTV
 */

import type { AnalyticsSaleRecord, FolderRecord, ShortLinkRecord } from '../api.js';
import { formatCurrency, LOST_SALE_STATUSES } from './insights.js';
import type { GroupBy } from './phase2.js';

function isLost(status: string | undefined): boolean {
  return (LOST_SALE_STATUSES as readonly string[]).includes(status ?? '');
}

// ─── 1. Creator / Promo Fee, ROAS & Net Profit ───────────────────────────────

export interface RoiMetrics {
  costCents: number | null;
  roas: number | null;
  profitCents: number | null;
}

export function computeRoi(netCents: number, costCents: number | null | undefined): RoiMetrics {
  const validCost =
    costCents !== null && costCents !== undefined && Number.isFinite(costCents) && costCents > 0
      ? Math.round(costCents)
      : null;
  if (validCost === null) {
    return { costCents: null, roas: null, profitCents: null };
  }
  return {
    costCents: validCost,
    roas: netCents / validCost,
    profitCents: Math.round(netCents) - validCost,
  };
}

export function formatRoas(roas: number | null): string {
  if (roas === null || !Number.isFinite(roas)) return '—';
  const rounded = roas >= 10 ? Math.round(roas) : Number(roas.toFixed(1));
  return `${rounded}x`;
}

export function formatSignedCurrency(cents: number): string {
  const rounded = Math.round(cents);
  if (rounded === 0) return '$0';
  if (rounded > 0) return `+${formatCurrency(rounded)}`;
  return `−${formatCurrency(Math.abs(rounded))}`;
}

export function parseDollarsToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0 || num > 10_000_000) return null;
  return Math.round(num * 100);
}

export function formatCentsInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

export function effectiveGroupCostCents(
  groupBy: GroupBy,
  key: string,
  folders: FolderRecord[],
  links: ShortLinkRecord[],
): { costCents: number | null; source: 'folder' | 'links' | null } {
  if (groupBy === 'folder') {
    const folder = key === '(none)' ? undefined : folders.find((f) => f.id === key);
    if (folder && folder.costCents !== null && folder.costCents > 0) {
      return { costCents: Math.round(folder.costCents), source: 'folder' };
    }
    const memberLinks = links.filter((l) => (l.folderId || '(none)') === key);
    const sum = memberLinks.reduce((acc, l) => acc + (l.costCents && l.costCents > 0 ? l.costCents : 0), 0);
    return sum > 0 ? { costCents: Math.round(sum), source: 'links' } : { costCents: null, source: null };
  }

  const memberLinks =
    groupBy === 'tag'
      ? key === '(none)'
        ? links.filter((l) => (l.tagIds ?? []).length === 0)
        : links.filter((l) => (l.tagIds ?? []).includes(key))
      : links.filter((l) => ((l.utmCampaign || '').trim() || '(none)') === key);

  const sum = memberLinks.reduce((acc, l) => acc + (l.costCents && l.costCents > 0 ? l.costCents : 0), 0);
  return sum > 0 ? { costCents: Math.round(sum), source: 'links' } : { costCents: null, source: null };
}

// ─── 2. New vs. Repeat Buyer Cohorts & Link LTV ──────────────────────────────

export interface BuyerCohortSummary {
  newOrders: number;
  newNetCents: number;
  repeatOrders: number;
  repeatNetCents: number;
  totalOrders: number;
  totalNetCents: number;
  uniqueBuyers: number;
  repeatBuyers: number;
  repeatSharePct: number;
  revenuePerBuyerCents: number;
}

export const EMPTY_COHORTS: BuyerCohortSummary = {
  newOrders: 0,
  newNetCents: 0,
  repeatOrders: 0,
  repeatNetCents: 0,
  totalOrders: 0,
  totalNetCents: 0,
  uniqueBuyers: 0,
  repeatBuyers: 0,
  repeatSharePct: 0,
  revenuePerBuyerCents: 0,
};

export interface LinkLtvRow {
  slug: string;
  newOrders: number;
  newNetCents: number;
  repeatOrders: number;
  repeatNetCents: number;
  totalNetCents: number;
  uniqueBuyers: number;
  repeatSharePct: number;
  revenuePerBuyerCents: number;
}

export function aggregateBuyerCohorts(sales: AnalyticsSaleRecord[]): BuyerCohortSummary {
  let newOrders = 0;
  let newNetCents = 0;
  let repeatOrders = 0;
  let repeatNetCents = 0;
  const uniqueBuyerSet = new Set<string>();
  const repeatBuyerSet = new Set<string>();

  for (const s of sales) {
    if (isLost(s.status)) continue;
    const net = Number(s.effectiveCents) || 0;
    const buyer = s.buyerKey || s.id;
    uniqueBuyerSet.add(buyer);

    if (s.isRepeatBuyer || s.buyerOrderNumber >= 2) {
      repeatOrders += 1;
      repeatNetCents += net;
      repeatBuyerSet.add(buyer);
    } else {
      newOrders += 1;
      newNetCents += net;
    }
  }

  const totalOrders = newOrders + repeatOrders;
  const totalNetCents = newNetCents + repeatNetCents;
  const uniqueBuyers = uniqueBuyerSet.size;
  return {
    newOrders,
    newNetCents,
    repeatOrders,
    repeatNetCents,
    totalOrders,
    totalNetCents,
    uniqueBuyers,
    repeatBuyers: repeatBuyerSet.size,
    repeatSharePct: totalNetCents > 0 ? Math.round((repeatNetCents / totalNetCents) * 100) : 0,
    revenuePerBuyerCents: uniqueBuyers > 0 ? Math.round(totalNetCents / uniqueBuyers) : 0,
  };
}

export function aggregateLinkLtv(sales: AnalyticsSaleRecord[]): LinkLtvRow[] {
  const bySlug = new Map<
    string,
    {
      newOrders: number;
      newNetCents: number;
      repeatOrders: number;
      repeatNetCents: number;
      buyers: Set<string>;
    }
  >();

  for (const s of sales) {
    if (isLost(s.status)) continue;
    const slug = s.slug || '(none)';
    const entry = bySlug.get(slug) ?? {
      newOrders: 0,
      newNetCents: 0,
      repeatOrders: 0,
      repeatNetCents: 0,
      buyers: new Set<string>(),
    };
    const net = Number(s.effectiveCents) || 0;
    entry.buyers.add(s.buyerKey || s.id);
    if (s.isRepeatBuyer || s.buyerOrderNumber >= 2) {
      entry.repeatOrders += 1;
      entry.repeatNetCents += net;
    } else {
      entry.newOrders += 1;
      entry.newNetCents += net;
    }
    bySlug.set(slug, entry);
  }

  return Array.from(bySlug.entries())
    .map(([slug, e]) => {
      const totalNetCents = e.newNetCents + e.repeatNetCents;
      const uniqueBuyers = e.buyers.size;
      return {
        slug,
        newOrders: e.newOrders,
        newNetCents: e.newNetCents,
        repeatOrders: e.repeatOrders,
        repeatNetCents: e.repeatNetCents,
        totalNetCents,
        uniqueBuyers,
        repeatSharePct: totalNetCents > 0 ? Math.round((e.repeatNetCents / totalNetCents) * 100) : 0,
        revenuePerBuyerCents: uniqueBuyers > 0 ? Math.round(totalNetCents / uniqueBuyers) : 0,
      };
    })
    .sort(
      (a, b) =>
        b.repeatNetCents - a.repeatNetCents ||
        b.revenuePerBuyerCents - a.revenuePerBuyerCents ||
        b.totalNetCents - a.totalNetCents,
    );
}
