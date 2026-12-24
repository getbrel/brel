/**
 * Weekly Monday Morning Digest computation and email templates (Phase 3).
 * Pure, dependency-free worker module with strict HTML escaping.
 */

import type { DigestPreview } from './types.js';

const LOST_STATUSES = new Set(['refunded', 'disputed', 'dispute_lost']);
const DAY_MS = 86_400_000;
const LEAK_MIN_CLICKS = 25;
const LEAK_EPC_RATIO = 0.25;
const MOBILE_GAP_MIN_CLICKS = 30;
const MOBILE_GAP_THRESHOLD = 0.4;

export interface DigestEventRow {
  eventType: string;
  slug: string;
  timestamp: string;
  device: string;
  saleStatus: string;
  saleAmountCents: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatMoney(cents: number): string {
  const rounded = Math.round(cents);
  const sign = rounded < 0 ? '−' : '';
  const abs = Math.abs(rounded);
  return `${sign}$${(abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: abs % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** ISO week identifier such as "2026-W52" (UTC). */
export function isoWeekKey(ms = Date.now()): string {
  const d = new Date(ms);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((target.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function computeDigestPreview(events: DigestEventRow[], nowMs = Date.now()): DigestPreview {
  const curStart = nowMs - 7 * DAY_MS;
  const priorStart = nowMs - 14 * DAY_MS;

  let clicks = 0;
  let orders = 0;
  let netCents = 0;
  let priorNetCents = 0;

  const bySlug = new Map<string, { clicks: number; orders: number; netCents: number }>();
  const byDevice = new Map<string, { clicks: number; orders: number }>();

  for (const ev of events) {
    const ts = Date.parse(ev.timestamp);
    if (Number.isNaN(ts) || ts < priorStart || ts > nowMs + 60_000) continue;

    if (ts < curStart) {
      if (ev.eventType === 'sale') priorNetCents += Number(ev.saleAmountCents) || 0;
      continue;
    }

    const slug = ev.slug || '(none)';
    const slugRow = bySlug.get(slug) ?? { clicks: 0, orders: 0, netCents: 0 };
    const devKey = (ev.device || '').toLowerCase();
    const devRow = devKey ? byDevice.get(devKey) ?? { clicks: 0, orders: 0 } : null;

    if (ev.eventType === 'click') {
      clicks += 1;
      slugRow.clicks += 1;
      if (devRow) devRow.clicks += 1;
    } else if (ev.eventType === 'sale') {
      const kept = !LOST_STATUSES.has(ev.saleStatus ?? '');
      const amt = Number(ev.saleAmountCents) || 0;
      netCents += amt;
      slugRow.netCents += amt;
      if (kept) {
        orders += 1;
        slugRow.orders += 1;
        if (devRow) devRow.orders += 1;
      }
    }

    bySlug.set(slug, slugRow);
    if (devKey && devRow) byDevice.set(devKey, devRow);
  }

  const deltaPct =
    priorNetCents > 0
      ? Math.round(((netCents - priorNetCents) / Math.abs(priorNetCents)) * 100)
      : netCents > 0
        ? null
        : 0;

  const epcCents = clicks > 0 ? Math.round(netCents / clicks) : 0;
  const buyRatePct = clicks > 0 ? Number(((orders / clicks) * 100).toFixed(1)) : 0;

  const slugEntries = Array.from(bySlug.entries());
  const topEntry = slugEntries
    .filter(([, r]) => r.netCents > 0)
    .sort((a, b) => b[1].netCents - a[1].netCents || b[1].orders - a[1].orders)[0];
  const topWinner = topEntry
    ? {
        slug: topEntry[0],
        netCents: topEntry[1].netCents,
        epcCents: topEntry[1].clicks > 0 ? Math.round(topEntry[1].netCents / topEntry[1].clicks) : 0,
        orders: topEntry[1].orders,
      }
    : null;

  const leaks = slugEntries
    .filter(([, r]) => {
      if (r.clicks < LEAK_MIN_CLICKS) return false;
      if (r.orders === 0 && r.netCents <= 0) return true;
      const linkEpc = r.netCents / r.clicks;
      return epcCents > 0 && linkEpc < epcCents * LEAK_EPC_RATIO;
    })
    .sort((a, b) => {
      const aZero = a[1].orders === 0 && a[1].netCents <= 0 ? 0 : 1;
      const bZero = b[1].orders === 0 && b[1].netCents <= 0 ? 0 : 1;
      if (aZero !== bZero) return aZero - bZero;
      return b[1].clicks - a[1].clicks;
    });
  const leakEntry = leaks[0];
  const worstLeak = leakEntry
    ? { slug: leakEntry[0], clicks: leakEntry[1].clicks, netCents: leakEntry[1].netCents }
    : null;

  const mobile = byDevice.get('mobile');
  const desktop = byDevice.get('desktop');
  let mobileGap: DigestPreview['mobileGap'] = null;
  if (
    mobile &&
    desktop &&
    mobile.clicks >= MOBILE_GAP_MIN_CLICKS &&
    desktop.clicks >= MOBILE_GAP_MIN_CLICKS &&
    desktop.orders > 0
  ) {
    const mRate = mobile.orders / mobile.clicks;
    const dRate = desktop.orders / desktop.clicks;
    const gap = 1 - mRate / dRate;
    if (gap >= MOBILE_GAP_THRESHOLD) {
      mobileGap = {
        mobileRatePct: Number((mRate * 100).toFixed(1)),
        desktopRatePct: Number((dRate * 100).toFixed(1)),
        gapPct: Math.round(gap * 100),
      };
    }
  }

  return {
    periodLabel: `${formatShortDate(curStart)} – ${formatShortDate(nowMs)}`,
    netCents,
    priorNetCents,
    deltaPct,
    orders,
    clicks,
    buyRatePct,
    epcCents,
    topWinner,
    worstLeak,
    mobileGap,
  };
}

export function buildWeeklyDigestEmail(params: {
  preview: DigestPreview;
  workspaceName: string;
  appHost: string;
}): { subject: string; text: string; html: string } {
  const { preview } = params;
  const safeHost = /^[a-z0-9.-]+$/i.test(params.appHost) ? params.appHost : 'getbrel.com';
  const safeName = params.workspaceName.trim().slice(0, 60) || 'your store';
  const dashboardUrl = `https://${safeHost}/?interval=7d`;
  const leakUrl = preview.worstLeak
    ? `https://${safeHost}/?interval=7d&inspect=${encodeURIComponent(preview.worstLeak.slug)}`
    : dashboardUrl;

  const deltaLabel =
    preview.deltaPct === null
      ? 'New sales'
      : preview.deltaPct === 0
        ? 'No change vs prior week'
        : `${preview.deltaPct > 0 ? '+' : '−'}${Math.abs(preview.deltaPct)}% vs prior week`;

  const subjectDelta =
    preview.deltaPct !== null && preview.deltaPct !== 0
      ? ` (${preview.deltaPct > 0 ? '+' : '−'}${Math.abs(preview.deltaPct)}%)`
      : '';
  const subject = `Your week on Brel: ${formatMoney(preview.netCents)}${subjectDelta}`.replace(/[\r\n]+/g, ' ');

  const lines: string[] = [
    `Weekly snapshot for ${safeName} (${preview.periodLabel})`,
    '',
    `Net sales kept: ${formatMoney(preview.netCents)} (${deltaLabel})`,
    `Orders: ${preview.orders.toLocaleString('en-US')} · ${preview.buyRatePct}% buy rate · ${preview.clicks.toLocaleString('en-US')} clicks · ${formatMoney(preview.epcCents)}/click`,
  ];
  if (preview.topWinner) {
    lines.push(
      '',
      `Top winner: /${preview.topWinner.slug} brought in ${formatMoney(preview.topWinner.netCents)} (${preview.topWinner.orders} orders · ${formatMoney(preview.topWinner.epcCents)}/click).`,
    );
  }
  if (preview.worstLeak) {
    lines.push(
      '',
      `Leaking traffic: /${preview.worstLeak.slug} had ${preview.worstLeak.clicks.toLocaleString('en-US')} clicks and ${formatMoney(preview.worstLeak.netCents)} sales.`,
      `Fix this link: ${leakUrl}`,
    );
  }
  if (preview.mobileGap) {
    lines.push(
      '',
      `Phone gap: Mobile shoppers bought ${preview.mobileGap.gapPct}% less often (${preview.mobileGap.mobileRatePct}% vs ${preview.mobileGap.desktopRatePct}% on computers).`,
    );
  }
  lines.push('', `Open Sales Overview: ${dashboardUrl}`, '', `— Brel (${safeHost})`);

  const winnerHtml = preview.topWinner
    ? `<div style="margin:0 0 12px;padding:12px 14px;background:#F4F9F6;border:1px solid #B7D7C5;border-left:3px solid #0F5132;border-radius:10px;">
         <div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#0F5132;margin-bottom:3px;">Top winner</div>
         <div style="font-size:14px;font-weight:700;color:#171614;">/${escapeHtml(preview.topWinner.slug)} brought in ${escapeHtml(formatMoney(preview.topWinner.netCents))}</div>
         <div style="font-size:12.5px;color:#4B463F;">${preview.topWinner.orders} orders · ${escapeHtml(formatMoney(preview.topWinner.epcCents))} per click</div>
       </div>`
    : '';

  const leakHtml = preview.worstLeak
    ? `<div style="margin:0 0 12px;padding:12px 14px;background:#FEF2F2;border:1px solid #FECACA;border-left:3px solid #991B1B;border-radius:10px;">
         <div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#991B1B;margin-bottom:3px;">Leaking traffic</div>
         <div style="font-size:14px;font-weight:700;color:#171614;">/${escapeHtml(preview.worstLeak.slug)}: ${preview.worstLeak.clicks.toLocaleString('en-US')} clicks, ${escapeHtml(formatMoney(preview.worstLeak.netCents))} sales</div>
         <div style="font-size:12.5px;color:#4B463F;margin-top:4px;"><a href="${escapeHtml(leakUrl)}" style="color:#991B1B;font-weight:600;text-decoration:underline;">Inspect &amp; swap destination →</a></div>
       </div>`
    : '';

  const mobileHtml = preview.mobileGap
    ? `<div style="margin:0 0 12px;padding:12px 14px;background:#FEF3C7;border:1px solid #F5D08A;border-left:3px solid #B45309;border-radius:10px;">
         <div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#92400E;margin-bottom:3px;">Phone gap</div>
         <div style="font-size:13.5px;font-weight:700;color:#171614;">Mobile shoppers bought ${preview.mobileGap.gapPct}% less often</div>
         <div style="font-size:12.5px;color:#4B463F;">${preview.mobileGap.mobileRatePct}% on phones vs ${preview.mobileGap.desktopRatePct}% on computers</div>
       </div>`
    : '';

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px 14px;background:#F8F6F1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#171614;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E5DFD3;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 24px 6px;">
          <div style="font-size:20px;font-weight:800;letter-spacing:-0.04em;color:#171614;">brel</div>
          <div style="font-size:12px;color:#70695F;margin-top:4px;">Monday snapshot · ${escapeHtml(preview.periodLabel)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 24px 24px;">
          <div style="margin:0 0 16px;padding:16px;background:#F8F6F1;border:1px solid #E5DFD3;border-radius:12px;">
            <div style="font-size:10.5px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;color:#70695F;">Net sales kept</div>
            <div style="font-size:32px;font-weight:700;letter-spacing:-0.02em;color:#171614;margin:4px 0 2px;">${escapeHtml(formatMoney(preview.netCents))}</div>
            <div style="font-size:12.5px;color:#0F5132;font-weight:600;">${escapeHtml(deltaLabel)}</div>
            <div style="font-size:12.5px;color:#4B463F;margin-top:8px;">
              ${preview.orders.toLocaleString('en-US')} orders · ${preview.buyRatePct}% buy rate · ${preview.clicks.toLocaleString('en-US')} clicks · ${escapeHtml(formatMoney(preview.epcCents))}/click
            </div>
          </div>
          ${winnerHtml}
          ${leakHtml}
          ${mobileHtml}
          <a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;margin-top:8px;padding:11px 18px;border-radius:10px;background:#0F5132;color:#FAF8F4;font-size:13.5px;font-weight:600;text-decoration:none;">Open Sales Overview</a>
        </td>
      </tr>
    </table>
    <p style="max-width:520px;margin:12px auto 0;text-align:center;font-size:11.5px;color:#70695F;">
      Sent weekly for ${escapeHtml(safeName)} · Turn off anytime under Preferences in Brel.
    </p>
  </body>
</html>`;

  return { subject, text: lines.join('\n'), html };
}
