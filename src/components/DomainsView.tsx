import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Globe, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import {
  createDomain,
  deleteDomain,
  updateDomain,
  verifyDomain,
  type CustomDomainRecord,
} from '../api.js';

interface DomainsViewProps {
  domains: CustomDomainRecord[];
  cnameTarget: string;
  plan?: 'free' | 'pro' | 'studio';
  domainLimit?: number;
  onOpenBilling?: () => void;
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const REGISTRAR_HINTS: Record<string, string> = {
  GoDaddy: 'Open DNS Records → Add New Record → choose CNAME, paste Name and Points to, then Save.',
  Namecheap: 'Open Advanced DNS → Add New Record → CNAME Record → paste Host and Target, then Save.',
  Cloudflare: 'Open DNS → Records → Add record → CNAME → set Proxy to DNS only while checking.',
  Shopify: 'Open Settings → Domains → DNS Settings → Add custom record → CNAME Record.',
  Other: 'Open your domain provider DNS page, add one CNAME record with the values below, and save.',
};

export function DomainsView({
  domains,
  cnameTarget,
  plan = 'free',
  domainLimit = 0,
  onOpenBilling,
  onRequireStepUp,
  onReload,
  onToast,
}: DomainsViewProps) {
  const [domainMode, setDomainMode] = useState<'subdomain' | 'dedicated'>('subdomain');
  const [prefix, setPrefix] = useState<'go' | 'shop' | 'links'>('go');
  const [baseDomain, setBaseDomain] = useState('');
  const [registrar, setRegistrar] = useState<string>('Namecheap');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const defaultDomain = domains.find((d) => d.isDefault) ?? domains[0] ?? null;
  const [rootRedirect, setRootRedirect] = useState(defaultDomain?.rootRedirect ?? '');
  const [expiredRedirect, setExpiredRedirect] = useState(defaultDomain?.expiredRedirect ?? '');

  useEffect(() => {
    setRootRedirect(defaultDomain?.rootRedirect ?? '');
    setExpiredRedirect(defaultDomain?.expiredRedirect ?? '');
  }, [defaultDomain?.id, defaultDomain?.rootRedirect, defaultDomain?.expiredRedirect]);

  const cleanBase = baseDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.replace(/\.+$/, '') ?? '';
  const candidateHost =
    domainMode === 'dedicated'
      ? cleanBase || 'yourbrand.co'
      : cleanBase
        ? cleanBase.includes('.') && cleanBase.startsWith(`${prefix}.`)
          ? cleanBase
          : `${prefix}.${cleanBase}`
        : `${prefix}.yourbrand.com`;
  const previewHost = candidateHost;
  const dnsRecordName = domainMode === 'dedicated' ? '@' : prefix;

  async function copy(id: string, text: string, msg: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast(msg);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      onToast('Could not copy');
    }
  }

  async function submitDomain(candidate: string) {
    setBusy('add');
    try {
      await createDomain({ hostname: candidate });
      setBaseDomain('');
      await onReload();
      onToast(`Added ${candidate} — check your connection once saved in DNS.`);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before connecting a brand domain.', () => submitDomain(candidate));
        return;
      }
      if (code === 'PLAN_UPGRADE_REQUIRED' && onOpenBilling) {
        onToast(err instanceof Error ? err.message : 'Upgrade required for more brand domains.');
        onOpenBilling();
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not add domain');
    } finally {
      setBusy(null);
    }
  }

  async function handleAddDomain(e: FormEvent) {
    e.preventDefault();
    if (!cleanBase) return;
    await submitDomain(candidateHost);
  }

  async function handleVerify(domain: CustomDomainRecord) {
    setBusy(`verify-${domain.id}`);
    try {
      const res = await verifyDomain(domain.id);
      await onReload();
      onToast(res.message);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not check connection');
    } finally {
      setBusy(null);
    }
  }

  async function handleSetDefault(domain: CustomDomainRecord) {
    setBusy(`def-${domain.id}`);
    try {
      await updateDomain(domain.id, { isDefault: true });
      await onReload();
      onToast(`${domain.hostname} is now your default brand domain`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update default');
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove(domain: CustomDomainRecord) {
    setBusy(`rm-${domain.id}`);
    try {
      await deleteDomain(domain.id);
      await onReload();
      onToast(`Removed ${domain.hostname}`);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before removing a brand domain.', () => handleRemove(domain));
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not remove domain');
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveSafetyNets(e: FormEvent) {
    e.preventDefault();
    if (!defaultDomain) return;
    setBusy('safety');
    try {
      await updateDomain(defaultDomain.id, {
        rootRedirect: rootRedirect.trim(),
        expiredRedirect: expiredRedirect.trim(),
      });
      await onReload();
      onToast('Saved safety net redirects');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save redirects');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="eyebrow">Managed Brand Domains</div>
          <h1 className="page-title">Use your own domain</h1>
          <p className="page-subtitle">
            Point one CNAME record to Brel. We handle automatic SSL, fast redirects, and first-party cookies (default 90 days, up to 1 year) so Safari &amp; iPhone sales aren&apos;t lost.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="pill-neutral">
            {domainLimit > 0
              ? `${domains.length} / ${domainLimit} on ${plan === 'studio' ? 'Studio' : 'Pro'}`
              : `${domains.length} connected · Free preview`}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void onReload()}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 18 }}>
        <form className="surface-card" style={{ display: 'grid', gap: 14 }} onSubmit={handleAddDomain}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <strong style={{ fontSize: 15.5 }}>Connect a brand domain</strong>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                Brel never touches your email (MX) or storefront records — only this link hostname.
              </p>
            </div>
            <div className="segmented" role="group" aria-label="Domain setup mode">
              <button
                type="button"
                className={`seg-btn ${domainMode === 'subdomain' ? 'active' : ''}`}
                onClick={() => setDomainMode('subdomain')}
              >
                Subdomain
              </button>
              <button
                type="button"
                className={`seg-btn ${domainMode === 'dedicated' ? 'active' : ''}`}
                onClick={() => setDomainMode('dedicated')}
              >
                Short domain
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 8 }}>
            {domainMode === 'subdomain' && (
              <div className="chip-row" role="group" aria-label="Subdomain prefix">
                {(['go', 'shop', 'links'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`chip-btn ${prefix === p ? 'active' : ''}`}
                    onClick={() => setPrefix(p)}
                  >
                    {p}.
                  </button>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {domainMode === 'subdomain' && (
                <span
                  className="mono"
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    padding: '9px 12px',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--r-md)',
                    background: 'var(--surface-subtle)',
                  }}
                >
                  {prefix}.
                </span>
              )}
              <input
                id="domain-base-input"
                className="input"
                style={{ flex: '1 1 200px', minWidth: 0 }}
                value={baseDomain}
                onChange={(e) => setBaseDomain(e.target.value)}
                placeholder={domainMode === 'dedicated' ? 'yourbrand.co' : 'yourbrand.com'}
                required
              />
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Your links will look like: <span className="mono short-url-host">{previewHost}/</span>
              <span className="mono short-url-slug">fall</span>
              {domainMode === 'subdomain' && ' · Unlocks first-party Safari cookie recovery.'}
            </div>
          </div>

          <div style={{ display: 'grid', gap: 8 }}>
            <span className="field-label" style={{ marginBottom: 0 }}>Where did you buy your domain?</span>
            <div className="chip-row">
              {Object.keys(REGISTRAR_HINTS).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`chip-btn ${registrar === r ? 'active' : ''}`}
                  onClick={() => setRegistrar(r)}
                >
                  {r}
                </button>
              ))}
            </div>
            <p
              style={{
                margin: 0,
                fontSize: 12.5,
                color: 'var(--ink-secondary)',
                background: 'var(--surface-subtle)',
                padding: '10px 12px',
                borderRadius: 'var(--r-sm)',
              }}
            >
              {REGISTRAR_HINTS[registrar]}
            </p>
          </div>

          <div style={{ display: 'grid', gap: 6 }}>
            <span className="field-label" style={{ marginBottom: 0 }}>Paste this one row in your domain settings</span>
            <div className="dns-grid">
              <div className="dns-cell">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>Type</div>
                  <strong className="mono" style={{ fontSize: 12.5, display: 'block' }}>CNAME</strong>
                </div>
              </div>
              <div className="dns-cell">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>Name</div>
                  <strong className="mono truncate" style={{ fontSize: 12.5, display: 'block' }}>{dnsRecordName}</strong>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void copy('dns-name', dnsRecordName, `Copied "${dnsRecordName}"`)}
                >
                  {copiedId === 'dns-name' ? <Check size={13} /> : <Copy size={13} />} Copy
                </button>
              </div>
              <div className="dns-cell">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>Points to</div>
                  <strong className="mono truncate" style={{ fontSize: 12.5, display: 'block' }}>{cnameTarget}</strong>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void copy('dns-target', cnameTarget, `Copied "${cnameTarget}"`)}
                >
                  {copiedId === 'dns-target' ? <Check size={13} /> : <Copy size={13} />} Copy
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button id="domain-add-btn" type="submit" className="btn btn-primary btn-sm" disabled={busy !== null || !cleanBase}>
              <Globe size={14} /> {busy === 'add' ? 'Adding…' : 'Add Domain'}
            </button>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Updates usually finish within 2–10 minutes after saving.
            </span>
          </div>
        </form>

        <section className="surface-card" style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15 }}>Active Domains</strong>
            <span className="pill-neutral">{domains.length} connected</span>
          </div>

          {domains.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              No brand domain yet. Add one above to replace generic links with your own brand.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {domains.map((dom, idx) => (
                <div
                  key={dom.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                    padding: '13px 14px',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--r-md)',
                    background: dom.status === 'active' ? '#fafffc' : 'var(--surface)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong className="mono" style={{ fontSize: 13.5 }}>{dom.hostname}</strong>
                      <span className={dom.status === 'active' ? 'pill-yes' : 'pill-amber'}>
                        {dom.status === 'active' ? (
                          <>
                            <ShieldCheck size={11} /> Active
                          </>
                        ) : (
                          'Waiting for DNS'
                        )}
                      </span>
                      {dom.isDefault && <span className="pill-neutral">Default</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {dom.status === 'active'
                        ? `${dom.linkCount} links · Automatic HTTPS on · First-party Safari tracking ready`
                        : 'Still updating — usually takes 2–10 minutes after saving your CNAME row.'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      id={idx === 0 ? 'domain-verify-btn' : undefined}
                      type="button"
                      className={dom.status === 'active' ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'}
                      disabled={busy !== null}
                      onClick={() => void handleVerify(dom)}
                    >
                      <RefreshCw size={13} />
                      {busy === `verify-${dom.id}` ? 'Checking…' : 'Check Connection'}
                    </button>
                    {!dom.isDefault && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy !== null}
                        onClick={() => void handleSetDefault(dom)}
                      >
                        Set Default
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: 'var(--danger-ink)' }}
                      aria-label={`Remove ${dom.hostname}`}
                      disabled={busy !== null}
                      onClick={() => void handleRemove(dom)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {defaultDomain && (
          <form className="surface-card" style={{ display: 'grid', gap: 12 }} onSubmit={handleSaveSafetyNets}>
            <div>
              <strong style={{ fontSize: 15 }}>Safety Nets (No dead 404 pages)</strong>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                Send curious visitors cleanly back to your store if they visit your bare domain or an expired promo link.
              </p>
            </div>
            <div className="form-2col">
              <div className="field-group">
                <label className="field-label" htmlFor="domain-root-redir">
                  When someone visits <code>{defaultDomain.hostname}</code> directly
                </label>
                <input
                  id="domain-root-redir"
                  className="input"
                  value={rootRedirect}
                  onChange={(e) => setRootRedirect(e.target.value)}
                  placeholder="https://yourstore.com"
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="domain-exp-redir">
                  When an old promo link expires
                </label>
                <input
                  id="domain-exp-redir"
                  className="input"
                  value={expiredRedirect}
                  onChange={(e) => setExpiredRedirect(e.target.value)}
                  placeholder="https://yourstore.com/shop"
                />
              </div>
            </div>
            <button
              id="domain-save-safety-btn"
              type="submit"
              className="btn btn-secondary btn-sm"
              style={{ justifySelf: 'start' }}
              disabled={busy !== null}
            >
              {busy === 'safety' ? 'Saving…' : 'Save Safety Nets'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
