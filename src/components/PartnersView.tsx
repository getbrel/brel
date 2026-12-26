import { useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  createPartner,
  createPayoutBatch,
  deletePartner,
  formatShortLinkDisplay,
  markPayoutBatchPaid,
  resolveHijackFlag,
  updatePartner,
  type HijackReason,
  type PartnerCodeAttributionMode,
  type PartnerCommissionType,
  type PartnerPayoutRail,
  type PartnerRecord,
  type PartnersDashboardResponse,
} from '../api.js';
import { formatCurrency } from '../analytics/insights.js';

interface PartnersViewProps {
  dashboard: PartnersDashboardResponse | null;
  defaultDomain?: string | null;
  shortHost?: string;
  displayShortHost?: string;
  initialFilter?: PartnerFilter;
  onOpenBilling?: () => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

export type PartnerFilter = 'all' | 'ready' | 'flagged' | 'paused';

const REASON_LABELS: Record<HijackReason, string> = {
  paid_channel_hijack: 'Paid ad / email hijack',
  coupon_no_click: 'No-click coupon order',
  code_leak_burst: 'Code leak spike',
  self_referral: 'Self-referral',
  refund_clawback: 'Refund clawback',
};

const RAIL_LABELS: Record<PartnerPayoutRail, string> = {
  wise: 'Wise Business CSV',
  mercury_ach: 'Mercury ACH CSV',
  paypal: 'PayPal Payouts CSV',
};

function downloadCsv(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function commissionLabel(p: PartnerRecord): string {
  if (p.commissionType === 'flat') {
    return `${formatCurrency(p.commissionFlatCents)} / order`;
  }
  const pct = p.commissionBps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(1)}%`;
}

export function PartnersView({
  dashboard,
  defaultDomain,
  shortHost = '',
  displayShortHost = 'brel.cc',
  initialFilter = 'all',
  onOpenBilling,
  onReload,
  onToast,
}: PartnersViewProps) {
  const [filter, setFilter] = useState<PartnerFilter>(initialFilter);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PartnerRecord | null>(null);
  const [payoutOpen, setPayoutOpen] = useState(false);

  // Add/Edit form state
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState('US');
  const [url, setUrl] = useState('');
  const [slug, setSlug] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [codeAttributionMode, setCodeAttributionMode] =
    useState<PartnerCodeAttributionMode>('allow_code_only');
  const [commissionType, setCommissionType] = useState<PartnerCommissionType>('percent');
  const [commissionPct, setCommissionPct] = useState('15');
  const [commissionFlat, setCommissionFlat] = useState('15');
  const [holdDays, setHoldDays] = useState('14');
  const [payoutMethod, setPayoutMethod] = useState<PartnerPayoutRail>('wise');
  const [payoutRecipient, setPayoutRecipient] = useState('');
  const [provisionStoreCode, setProvisionStoreCode] = useState(false);
  const [saving, setSaving] = useState(false);

  // Payout drawer state
  const [payoutRail, setPayoutRail] = useState<PartnerPayoutRail>('wise');
  const [periodLabel, setPeriodLabel] = useState(() =>
    new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
  );
  const [batchBusy, setBatchBusy] = useState(false);

  const partners = dashboard?.partners ?? [];
  const flags = dashboard?.flags ?? [];
  const batches = dashboard?.batches ?? [];
  const summary = dashboard?.summary ?? {
    activePartners: 0,
    clearedCents: 0,
    pendingCents: 0,
    paidYtdCents: 0,
    cashProtectedCents: 0,
    openFlagsCount: 0,
    partnersOver1099Count: 0,
    year: new Date().getUTCFullYear(),
  };

  const openFlags = useMemo(() => flags.filter((f) => f.resolution === 'open'), [flags]);

  const filteredPartners = useMemo(() => {
    return partners.filter((p) => {
      if (filter === 'ready') return p.clearedCents > 0;
      if (filter === 'flagged') return p.openFlagsCount > 0;
      if (filter === 'paused') return p.status === 'paused';
      return true;
    });
  }, [partners, filter]);

  function openAddModal() {
    setEditing(null);
    setDisplayName('');
    setHandle('');
    setEmail('');
    setCountry('US');
    setUrl('');
    setSlug('');
    setPromoCode('');
    setCodeAttributionMode('allow_code_only');
    setCommissionType('percent');
    setCommissionPct('15');
    setCommissionFlat('15');
    setHoldDays('14');
    setPayoutMethod('wise');
    setPayoutRecipient('');
    setProvisionStoreCode(false);
    setModalOpen(true);
  }

  function openEditModal(p: PartnerRecord) {
    setEditing(p);
    setDisplayName(p.displayName);
    setHandle(p.handle);
    setEmail(p.email);
    setCountry(p.country);
    setUrl('');
    setSlug(p.linkSlug);
    setPromoCode(p.promoCode);
    setCodeAttributionMode(p.codeAttributionMode || 'allow_code_only');
    setCommissionType(p.commissionType);
    setCommissionPct(String(p.commissionBps / 100));
    setCommissionFlat(String(p.commissionFlatCents / 100));
    setHoldDays(String(p.holdDays));
    setPayoutMethod(p.payoutMethod);
    setPayoutRecipient(p.payoutRecipient);
    setProvisionStoreCode(false);
    setModalOpen(true);
  }

  async function handleSavePartner(e: FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) return;
    setSaving(true);
    try {
      const bps = commissionType === 'percent' ? Math.round((Number(commissionPct) || 0) * 100) : 0;
      const flatCents = commissionType === 'flat' ? Math.round((Number(commissionFlat) || 0) * 100) : 0;
      const holds = Math.max(0, Math.min(90, Math.round(Number(holdDays) || 0)));

      if (editing) {
        await updatePartner(editing.id, {
          displayName: displayName.trim(),
          handle: handle.trim(),
          email: email.trim(),
          country: country.trim().toUpperCase() || 'US',
          commissionType,
          commissionBps: bps,
          commissionFlatCents: flatCents,
          holdDays: holds,
          promoCode: promoCode.trim().toUpperCase(),
          codeAttributionMode,
          payoutMethod,
          payoutRecipient: payoutRecipient.trim() || email.trim(),
        });
        onToast(`Updated ${displayName.trim()}.`);
      } else {
        const res = await createPartner({
          displayName: displayName.trim(),
          handle: handle.trim() || undefined,
          email: email.trim() || undefined,
          country: country.trim().toUpperCase() || 'US',
          url: url.trim() || undefined,
          slug: slug.trim() || undefined,
          promoCode: promoCode.trim().toUpperCase() || undefined,
          codeAttributionMode,
          commissionType,
          commissionBps: bps,
          commissionFlatCents: flatCents,
          holdDays: holds,
          payoutMethod,
          payoutRecipient: payoutRecipient.trim() || email.trim() || undefined,
          provisionStoreCode,
        });
        onToast(
          res.storeCodeResult?.warning
            ? `Added ${res.partner.displayName}. ${res.storeCodeResult.warning}`
            : `Added ${res.partner.displayName}.`,
        );
      }
      setModalOpen(false);
      await onReload();
    } catch (err) {
      if ((err as { code?: string })?.code === 'PLAN_UPGRADE_REQUIRED' && onOpenBilling) {
        onToast(err instanceof Error ? err.message : 'Start your 14-day free trial to add partners.');
        onOpenBilling();
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not save partner.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(p: PartnerRecord) {
    try {
      await deletePartner(p.id);
      setModalOpen(false);
      await onReload();
      onToast(`Removed ${p.displayName}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete partner.');
    }
  }

  async function handleResolve(flagId: string, resolution: 'blocked' | 'dismissed') {
    try {
      await resolveHijackFlag(flagId, resolution);
      await onReload();
      onToast(resolution === 'blocked' ? 'Commission kept blocked.' : 'Flag dismissed and commission released.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update flag.');
    }
  }

  async function handleDraftBatch() {
    setBatchBusy(true);
    try {
      const res = await createPayoutBatch({
        rail: payoutRail,
        periodLabel: periodLabel.trim() || 'Payout',
      });
      downloadCsv(`brel-payout-${payoutRail}-${res.batch.id}.csv`, res.csv);
      await onReload();
      onToast(`Exported ${RAIL_LABELS[payoutRail]} for ${formatCurrency(res.batch.totalCents)}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'No cleared payouts ready yet.');
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleMarkPaid(batchId: string) {
    try {
      await markPayoutBatchPaid(batchId);
      await onReload();
      onToast('Batch marked paid. YTD totals updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not mark batch paid.');
    }
  }

  async function copyPortal(p: PartnerRecord) {
    const portalUrl = `${window.location.origin}/p/${p.portalToken}`;
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopiedId(p.id);
      onToast(`Copied ${p.displayName}'s creator portal link.`);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      onToast('Could not copy link.');
    }
  }

  const dubWouldCharge = Math.round(summary.clearedCents * 0.05);

  return (
    <div id="partners-view">
      <div className="page-header">
        <div>
          <div className="eyebrow">Anti-hijack payouts</div>
          <h1 className="page-title">Partners</h1>
          <p className="page-subtitle">
            Track creators, hold commissions past refunds, stop no-click coupon hijacks, and export payout batches at 0% Brel markup.
          </p>
        </div>
        <div className="page-header-actions">
          <button
            id="open-payout-drawer-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setPayoutOpen(true)}
          >
            <Download size={14} /> Export Payout Batch
          </button>
          <button id="add-partner-btn" type="button" className="btn btn-primary btn-sm" onClick={openAddModal}>
            <Plus size={14} /> Add partner
          </button>
        </div>
      </div>

      <div className="v2-partner-kpis">
        <div className="kpi-card">
          <div className="kpi-label">Cleared to Pay</div>
          <div className="kpi-val">{formatCurrency(summary.clearedCents)}</div>
          <span className="kpi-sub">{formatCurrency(summary.pendingCents)} in hold window</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Cash Protected</div>
          <div className="kpi-val" style={{ color: 'var(--emerald-ink)' }}>
            {formatCurrency(summary.cashProtectedCents)}
          </div>
          <span className="kpi-sub">{summary.openFlagsCount} open review flag(s)</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Brel Payout Markup</div>
          <div className="kpi-val">0%</div>
          <span className="kpi-sub">Direct Wise, ACH, or PayPal CSV</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active Partners</div>
          <div className="kpi-val">{summary.activePartners}</div>
          <span className="kpi-sub">{summary.partnersOver1099Count} over $2k US 1099</span>
        </div>
      </div>

      <div className="v2-filter-row" role="group" aria-label="Filter partners">
        {([
          { key: 'all', label: `All (${partners.length})` },
          { key: 'ready', label: `Ready to Pay (${partners.filter((p) => p.clearedCents > 0).length})` },
          { key: 'flagged', label: `Flagged (${partners.filter((p) => p.openFlagsCount > 0).length})` },
          { key: 'paused', label: `Paused (${partners.filter((p) => p.status === 'paused').length})` },
        ] as const).map((pill) => (
          <button
            key={pill.key}
            id={`partner-filter-${pill.key}`}
            type="button"
            className={`chip-btn ${filter === pill.key ? 'active' : ''}`}
            onClick={() => setFilter(pill.key)}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {openFlags.length > 0 && (
        <section className="surface-card v2-flag-card" id="hijack-review-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={16} color="#92400e" />
              <strong style={{ fontSize: 14.5 }}>Needs review ({openFlags.length})</strong>
            </div>
            <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>Held automatically before payout</span>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {openFlags.map((flag) => (
              <div key={flag.id} className="v2-flag-row">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5 }}>{flag.partnerName}</strong>
                    <span className="pill-amber">{REASON_LABELS[flag.reason]}</span>
                    {flag.promoCode && <span className="v2-code-pill mono">{flag.promoCode}</span>}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    {flag.details} Held: <strong className="mono">{formatCurrency(flag.savedCents)}</strong>
                  </div>
                </div>
                <div className="v2-row-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleResolve(flag.id, 'blocked')}
                  >
                    Keep Blocked
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleResolve(flag.id, 'dismissed')}
                  >
                    Approve Commission
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {filteredPartners.length === 0 ? (
        <div className="surface-card v2-empty-card">
          <strong style={{ fontSize: 15 }}>No partners match this view</strong>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)', maxWidth: 460 }}>
            Add a creator with a link, backup code, and refund hold window. They get a read-only mobile page with zero shopper personal data.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={openAddModal}>
            <Plus size={14} /> Add partner
          </button>
        </div>
      ) : (
        <div className="surface-card v2-table-card">
          <table className="v2-ledger-table">
            <thead>
              <tr>
                <th>Partner</th>
                <th>Link &amp; Code</th>
                <th>Terms</th>
                <th className="num">Net Sales</th>
                <th className="num">Pending / Cleared</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredPartners.map((p) => {
                const info = formatShortLinkDisplay(p.linkSlug || p.slug, defaultDomain, shortHost, displayShortHost);
                return (
                  <tr key={p.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{p.displayName}</strong>
                        {p.openFlagsCount > 0 && <span className="pill-amber">{p.openFlagsCount} flag</span>}
                        {p.requires1099 && <span className="v2-source-pill neutral">1099</span>}
                      </div>
                      <span className="mono v2-subline">{p.handle} · {p.country}</span>
                    </td>
                    <td>
                      <span className="mono" style={{ fontSize: 12.5, display: 'block' }}>{info.displayText}</span>
                      {p.promoCode ? (
                        <span className="v2-code-pill mono" style={{ marginTop: 4 }}>{p.promoCode}</span>
                      ) : (
                        <span className="v2-subline">No backup code</span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontSize: 13 }}>{commissionLabel(p)}</div>
                      <span className="v2-subline">{p.holdDays}d hold</span>
                    </td>
                    <td className="num mono">
                      <strong>{formatCurrency(p.netSalesCents)}</strong>
                      <span className="v2-subline">{p.orders} orders</span>
                    </td>
                    <td className="num mono">
                      <div style={{ color: 'var(--emerald-ink)', fontWeight: 700 }}>{formatCurrency(p.clearedCents)}</div>
                      <span className="v2-subline">{formatCurrency(p.pendingCents)} pending</span>
                    </td>
                    <td className="num">
                      <div className="v2-row-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void copyPortal(p)}
                        >
                          {copiedId === p.id ? <Check size={13} /> : <Copy size={13} />} Portal
                        </button>
                        <a
                          href={`/p/${encodeURIComponent(p.portalToken)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Open ${p.displayName} portal`}
                        >
                          <ExternalLink size={13} />
                        </a>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Edit ${p.displayName}`}
                          onClick={() => openEditModal(p)}
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="v2-mobile-cards">
            {filteredPartners.map((p) => (
              <div key={p.id} className="v2-mobile-card" style={{ cursor: 'default' }}>
                <div className="v2-mobile-card-top">
                  <div>
                    <strong style={{ display: 'block', fontSize: 14 }}>{p.displayName}</strong>
                    <span className="mono v2-subline">
                      {p.handle} · {p.promoCode || p.linkSlug}
                    </span>
                  </div>
                  {p.openFlagsCount > 0 ? (
                    <span className="pill-amber">{p.openFlagsCount} flag</span>
                  ) : (
                    <span className="v2-source-pill">{commissionLabel(p)}</span>
                  )}
                </div>
                <div className="v2-mobile-metrics mono">
                  <div><span>Net Sales</span>{formatCurrency(p.netSalesCents)}</div>
                  <div><span>Pending</span>{formatCurrency(p.pendingCents)}</div>
                  <div><span>Cleared</span><strong>{formatCurrency(p.clearedCents)}</strong></div>
                </div>
                <div className="v2-row-actions" style={{ justifyContent: 'flex-start' }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyPortal(p)}>
                    <Copy size={13} /> Portal Link
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEditModal(p)}>
                    <Pencil size={13} /> Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Partner Modal */}
      {modalOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? 'Edit partner' : 'Add partner'}
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form className="modal-sheet" style={{ maxWidth: 540 }} onSubmit={handleSavePartner}>
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="modal-header">
              <div>
                <div className="eyebrow">Creator &amp; Code</div>
                <h2 className="modal-title">{editing ? `Edit ${editing.displayName}` : 'Add partner'}</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="sheet-body" style={{ display: 'grid', gap: 12 }}>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-name">Name</label>
                  <input id="prt-name" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required placeholder="Maya Lin" />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-handle">Handle</label>
                  <input id="prt-handle" className="input mono" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@maya" />
                </div>
              </div>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-email">Email (for payouts &amp; 1099)</label>
                  <input id="prt-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="maya@example.com" />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-country">Country code</label>
                  <input id="prt-country" className="input mono" value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} placeholder="US" />
                </div>
              </div>
              {!editing && (
                <div className="form-2col">
                  <div className="field-group">
                    <label className="field-label" htmlFor="prt-url">Store destination URL</label>
                    <input id="prt-url" className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourstore.com/serum" />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="prt-slug">Short slug</label>
                    <input id="prt-slug" className="input mono" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="maya" />
                  </div>
                </div>
              )}
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-code">Backup discount code</label>
                  <input id="prt-code" className="input mono" value={promoCode} onChange={(e) => setPromoCode(e.target.value)} placeholder="MAYA15" />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-hold">Refund hold (days)</label>
                  <input id="prt-hold" className="input mono" type="number" min={0} max={90} value={holdDays} onChange={(e) => setHoldDays(e.target.value)} />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="prt-code-mode">
                  Code-only orders (no link click)
                </label>
                <select
                  id="prt-code-mode"
                  className="select"
                  value={codeAttributionMode}
                  onChange={(e) =>
                    setCodeAttributionMode(e.target.value as PartnerCodeAttributionMode)
                  }
                >
                  <option value="allow_code_only">
                    Allow organic code-only orders (still hold paid ad &amp; email hijacks)
                  </option>
                  <option value="require_click">
                    Require creator link click in past 30 days (strict)
                  </option>
                </select>
              </div>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-comm-type">Commission type</label>
                  <select id="prt-comm-type" className="select" value={commissionType} onChange={(e) => setCommissionType(e.target.value as PartnerCommissionType)}>
                    <option value="percent">Percent of net sales</option>
                    <option value="flat">Flat fee per order ($)</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-comm-val">
                    {commissionType === 'percent' ? 'Percent (%)' : 'Flat amount ($)'}
                  </label>
                  <input
                    id="prt-comm-val"
                    className="input mono"
                    type="number"
                    min={0}
                    step="0.5"
                    value={commissionType === 'percent' ? commissionPct : commissionFlat}
                    onChange={(e) => (commissionType === 'percent' ? setCommissionPct(e.target.value) : setCommissionFlat(e.target.value))}
                  />
                </div>
              </div>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-rail">Preferred payout rail</label>
                  <select id="prt-rail" className="select" value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value as PartnerPayoutRail)}>
                    <option value="wise">Wise Business CSV</option>
                    <option value="mercury_ach">Mercury ACH CSV</option>
                    <option value="paypal">PayPal Payouts CSV</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="prt-recipient">Payout recipient email</label>
                  <input id="prt-recipient" className="input" value={payoutRecipient} onChange={(e) => setPayoutRecipient(e.target.value)} placeholder="Same as email" />
                </div>
              </div>
              {!editing && promoCode.trim() && (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  <input type="checkbox" checked={provisionStoreCode} onChange={(e) => setProvisionStoreCode(e.target.checked)} />
                  Also try creating this code in my connected Shopify or Stripe store
                </label>
              )}
            </div>
            <div className="sheet-footer">
              {editing ? (
                <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger-ink)' }} onClick={() => void handleDelete(editing)}>
                  <Trash2 size={13} /> Delete
                </button>
              ) : (
                <span />
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModalOpen(false)}>Cancel</button>
                <button id="prt-save-btn" type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Partner'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Payout Batch & 1099 Drawer */}
      {payoutOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Export payout batch"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPayoutOpen(false);
          }}
        >
          <div className="modal-sheet" style={{ maxWidth: 540 }}>
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="modal-header">
              <div>
                <div className="eyebrow">0% Brel Payout Markup</div>
                <h2 className="modal-title">Export Payout Batch</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setPayoutOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="sheet-body" style={{ display: 'grid', gap: 14 }}>
              <div className="surface-card-tight" style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}>
                  <span>Ready to pay (after holds &amp; refunds)</span>
                  <strong className="mono">{formatCurrency(summary.clearedCents)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  <span>Brel markup</span>
                  <strong className="mono" style={{ color: 'var(--emerald-ink)' }}>$0 (0%)</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  <span>What a 5% platform rake would cost</span>
                  <span className="mono">{formatCurrency(dubWouldCharge)}</span>
                </div>
              </div>

              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="batch-rail">Payout format</label>
                  <select id="batch-rail" className="select" value={payoutRail} onChange={(e) => setPayoutRail(e.target.value as PartnerPayoutRail)}>
                    <option value="wise">Wise Business CSV</option>
                    <option value="mercury_ach">Mercury ACH CSV</option>
                    <option value="paypal">PayPal Payouts CSV</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="batch-period">Period label</label>
                  <input id="batch-period" className="input" value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} />
                </div>
              </div>

              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                Upload the downloaded file into your own Wise, Mercury, or PayPal account. Standard bank or rail fees apply.
              </p>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  id="draft-payout-csv-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={batchBusy || summary.clearedCents === 0}
                  onClick={() => void handleDraftBatch()}
                >
                  <Download size={14} /> {batchBusy ? 'Exporting...' : 'Draft & Download CSV'}
                </button>
                <a
                  id="download-1099-csv-btn"
                  className="btn btn-secondary btn-sm"
                  href={`/api/payouts/1099-summary.csv?year=${summary.year}`}
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={14} /> Year-End 1099 CSV ({summary.year})
                </a>
              </div>

              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, display: 'grid', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>Batch History</strong>
                {batches.length === 0 ? (
                  <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>No batches exported yet.</span>
                ) : (
                  batches.map((b) => (
                    <div key={b.id} className="v2-flag-row">
                      <div>
                        <strong style={{ fontSize: 13 }}>{b.periodLabel}</strong>
                        <span className="v2-subline mono">
                          {formatCurrency(b.totalCents)} · {b.partnerCount} partner(s) · {b.rail}
                        </span>
                      </div>
                      <div className="v2-row-actions">
                        <a
                          href={`/api/payouts/batches/${encodeURIComponent(b.id)}/csv?rail=${b.rail}`}
                          className="btn btn-ghost btn-sm"
                          style={{ textDecoration: 'none' }}
                        >
                          CSV
                        </a>
                        {b.status === 'paid' ? (
                          <span className="pill-yes">Paid</span>
                        ) : (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleMarkPaid(b.id)}>
                            Mark Paid
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="sheet-footer">
              <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>US 2026 1099-NEC threshold: $2,000 paid YTD</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPayoutOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
