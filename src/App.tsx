import { useCallback, useEffect, useState } from 'react';
import { Blocks, Bot, Globe, Link2, Plus, TrendingUp } from 'lucide-react';
import {
  fetchAgentKeys,
  fetchBillingStatus,
  fetchDomains,
  fetchEvents,
  fetchFolders,
  fetchLinks,
  fetchMe,
  fetchSales,
  fetchSavedViews,
  fetchTags,
  fetchUtmTemplates,
  formatShortLinkDisplay,
  logout,
  type AgentKeyRecord,
  type AnalyticsEventRecord,
  type AnalyticsSaleRecord,
  type AuthMode,
  type BillingStatusResponse,
  type CustomDomainRecord,
  type FolderRecord,
  type OAuthProvidersInfo,
  type SavedViewRecord,
  type SessionUser,
  type ShortLinkRecord,
  type TagRecord,
  type UtmTemplateRecord,
} from './api.js';
import { AccountMenu, type AccountTab } from './components/AccountMenu.js';
import { AccountSheet } from './components/AccountSheet.js';
import { AgentsMcpView } from './components/AgentsMcpView.js';
import { AnalyticsView } from './components/AnalyticsView.js';
import { AuthGate } from './components/AuthGate.js';
import { BillingView } from './components/BillingView.js';
import { BrelWordmark } from './components/BrelMark.js';
import { CommandPalette } from './components/CommandPalette.js';
import { ConversionsView } from './components/ConversionsView.js';
import { DomainsView } from './components/DomainsView.js';
import { LinkBuilderModal } from './components/LinkBuilderModal.js';
import { LinksView } from './components/LinksView.js';
import { LibraryView } from './components/ManageViews.js';
import { MfaGate } from './components/MfaGate.js';
import { PublicSponsorReportView } from './components/PublicSponsorReportView.js';
import { SetupWalkthroughModal } from './components/SetupWalkthroughModal.js';
import { Sidebar, type NavPage } from './components/Sidebar.js';
import { duckDbEngine, type AnalyticsFilters } from './duckdb/engine.js';

export function App() {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';
  if (path.startsWith('/stats/')) {
    const token = decodeURIComponent(path.slice('/stats/'.length).replace(/\/+$/, ''));
    if (token) {
      return <PublicSponsorReportView token={token} />;
    }
  }
  if (path.startsWith('/s/') && path !== '/s/analytics.js') {
    const token = decodeURIComponent(path.slice('/s/'.length).replace(/\/+$/, ''));
    if (token) {
      return <PublicSponsorReportView token={token} />;
    }
  }
  return <AuthenticatedApp />;
}

interface StepUpRequest {
  reason: string;
  onComplete?: () => void | Promise<void>;
}

function AuthenticatedApp() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('app-auth');
  const [oauthProviders, setOauthProviders] = useState<OAuthProvidersInfo | undefined>(undefined);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [emailCodeEnabled, setEmailCodeEnabled] = useState(false);
  const [sandboxMode, setSandboxMode] = useState(false);
  const [shortHost, setShortHost] = useState('');
  const [displayShortHost, setDisplayShortHost] = useState('brel.cc');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [initialAuthError, setInitialAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [activePage, setActivePage] = useState<NavPage>('engagement');
  const [analyticsTab, setAnalyticsTab] = useState<'overview' | 'activity'>('overview');

  const [links, setLinks] = useState<ShortLinkRecord[]>([]);
  const [domains, setDomains] = useState<CustomDomainRecord[]>([]);
  const [cnameTarget, setCnameTarget] = useState('cname.brel.cc');
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [utmTemplates, setUtmTemplates] = useState<UtmTemplateRecord[]>([]);
  const [agentKeys, setAgentKeys] = useState<AgentKeyRecord[]>([]);
  const [events, setEvents] = useState<AnalyticsEventRecord[]>([]);
  const [sales, setSales] = useState<AnalyticsSaleRecord[]>([]);
  const [savedViews, setSavedViews] = useState<SavedViewRecord[]>([]);
  const [initialInspectSlug, setInitialInspectSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [datasetVersion, setDatasetVersion] = useState(0);

  const [filters, setFilters] = useState<AnalyticsFilters>({ interval: '30d' });

  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<ShortLinkRecord | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [accountTab, setAccountTab] = useState<AccountTab | null>(null);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [stepUpRequest, setStepUpRequest] = useState<StepUpRequest | null>(null);
  const [extensionsTab, setExtensionsTab] = useState<'overview' | 'stripe' | 'shopify'>('overview');
  const [shopifyError, setShopifyError] = useState<{ message: string; ref?: string } | null>(null);
  const [walkthroughDismissed, setWalkthroughDismissed] = useState(() => {
    try {
      return window.localStorage.getItem('brel_walkthrough_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [walkthroughCompleted, setWalkthroughCompleted] = useState(() => {
    try {
      return window.localStorage.getItem('brel_walkthrough_done') === '1';
    } catch {
      return false;
    }
  });
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const requestStepUp = useCallback((reason: string, onComplete?: () => void | Promise<void>) => {
    setStepUpRequest({ reason, onComplete });
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setLoading(true);
    try {
      const [lnks, domRes, bilRes, tgs, flds, utms, keys, evts, sls, svws] = await Promise.all([
        fetchLinks(),
        fetchDomains().catch(() => ({ domains: [], cnameTarget: 'cname.brel.cc' })),
        fetchBillingStatus().catch(() => null),
        fetchTags(),
        fetchFolders(),
        fetchUtmTemplates(),
        fetchAgentKeys(),
        fetchEvents(3500),
        fetchSales(2000).catch(() => []),
        fetchSavedViews().catch(() => []),
      ]);
      setLinks(lnks);
      setDomains(domRes.domains);
      setCnameTarget(domRes.cnameTarget);
      if (bilRes) setBilling(bilRes);
      setTags(tgs);
      setFolders(flds);
      setUtmTemplates(utms);
      setAgentKeys(keys);
      setEvents(evts);
      setSales(sls);
      setSavedViews(svws);
      await duckDbEngine.loadDataset(evts, lnks, sls, flds, tgs);
      setDatasetVersion((v) => v + 1);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'MFA_REQUIRED') {
        setUser((prev) => (prev ? { ...prev, mfaVerified: false } : prev));
        return;
      }
      showToast(err instanceof Error ? err.message : 'Could not load your workspace');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const checkAuth = useCallback(async () => {
    try {
      const meRes = await fetchMe();
      setConnectionError(null);
      if (meRes.authMode) setAuthMode(meRes.authMode);
      if (meRes.oauthProviders) setOauthProviders(meRes.oauthProviders);
      if (meRes.turnstileSiteKey !== undefined) setTurnstileSiteKey(meRes.turnstileSiteKey);
      if (meRes.emailCodeEnabled !== undefined) setEmailCodeEnabled(meRes.emailCodeEnabled);
      if (meRes.shortHost !== undefined) setShortHost(meRes.shortHost);
      if (meRes.displayShortHost) setDisplayShortHost(meRes.displayShortHost);
      if (meRes.cnameTarget) setCnameTarget(meRes.cnameTarget);
      setSandboxMode(Boolean(meRes.sandboxMode));
      if (meRes.user) setUser(meRes.user);
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : 'Could not reach Brel server.');
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('auth_error');
    const shopifyErr = params.get('shopify_error');
    const shopifyOk = params.get('shopify');
    const tab = params.get('tab');
    const intervalParam = params.get('interval');
    const inspectParam = params.get('inspect');

    if (intervalParam && ['24h', '7d', '30d', '90d', 'all'].includes(intervalParam)) {
      setFilters((prev) => ({ ...prev, interval: intervalParam as AnalyticsFilters['interval'] }));
    }
    if (inspectParam) {
      setActivePage('engagement');
      setAnalyticsTab('overview');
      setInitialInspectSlug(inspectParam.replace(/^\/+/, ''));
    }
    if (intervalParam || inspectParam) {
      window.history.replaceState({}, '', '/');
    }

    if (authErr) {
      setInitialAuthError(authErr);
      window.history.replaceState({}, '', '/');
    }
    if (tab === 'conversions') {
      setActivePage('conversions');
      if (shopifyOk === 'connected') {
        setShopifyError(null);
        setExtensionsTab('shopify');
        showToast('Shopify store connected!');
        window.history.replaceState({}, '', '/');
      } else if (shopifyErr) {
        setShopifyError({ message: shopifyErr, ref: params.get('shopify_ref') || undefined });
        setExtensionsTab('shopify');
        window.history.replaceState({}, '', '/');
      }
    } else if (tab === 'billing') {
      setActivePage('billing');
    } else if (tab === 'domains') {
      setActivePage('domains');
    }

    void checkAuth();
  }, [checkAuth, showToast]);

  const sessionAllowed = Boolean(user && (!user.requireMfaAlways || user.mfaVerified));

  useEffect(() => {
    if (sessionAllowed) {
      try {
        window.localStorage.setItem('brel_has_account', '1');
      } catch {}
      void loadWorkspaceData();
    }
  }, [sessionAllowed, user?.id, user?.workspaceSlug, loadWorkspaceData]);

  useEffect(() => {
    if (!sessionAllowed) return;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setStepUpRequest(null);
        return;
      }
      if (
        !inInput &&
        !builderOpen &&
        !paletteOpen &&
        !walkthroughOpen &&
        !stepUpRequest &&
        accountTab === null &&
        e.key.toLowerCase() === 'c'
      ) {
        e.preventDefault();
        setEditingLink(null);
        setBuilderOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionAllowed, builderOpen, paletteOpen, walkthroughOpen, stepUpRequest, accountTab]);

  async function handleLogout() {
    const res = await logout().catch(() => ({ ok: true, redirectUrl: null }));
    setUser(null);
    setLinks([]);
    setEvents([]);
    setSales([]);
    setSavedViews([]);
    setBilling(null);
    setStepUpRequest(null);
    if (res.redirectUrl) window.location.assign(res.redirectUrl);
  }

  if (!authChecked) {
    return (
      <div className="auth-page">
        <div style={{ color: 'var(--ink-muted)', fontSize: 13 }}>Opening Brel…</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        authMode={authMode}
        oauthProviders={oauthProviders}
        turnstileSiteKey={turnstileSiteKey}
        emailCodeEnabled={emailCodeEnabled}
        sandboxMode={sandboxMode}
        connectionError={connectionError}
        initialError={initialAuthError}
        onRetryConnection={checkAuth}
        onSignedIn={(signedUser) => {
          setConnectionError(null);
          setInitialAuthError(null);
          setUser(signedUser);
        }}
      />
    );
  }

  // Only enforce a full-screen Day-0 MFA wall if the user opted into "Always require 2-step sign-in".
  if (user.requireMfaAlways && !user.mfaVerified) {
    return (
      <MfaGate
        user={user}
        variant="fullscreen"
        onVerified={(verifiedUser) => setUser(verifiedUser)}
        onLogout={() => void handleLogout()}
      />
    );
  }

  function dismissWalkthrough() {
    setWalkthroughDismissed(true);
    try {
      window.localStorage.setItem('brel_walkthrough_dismissed', '1');
    } catch {}
  }

  function completeWalkthrough() {
    setWalkthroughCompleted(true);
    setWalkthroughDismissed(true);
    setWalkthroughOpen(false);
    setActivePage('engagement');
    setAnalyticsTab('overview');
    try {
      window.localStorage.setItem('brel_walkthrough_done', '1');
      window.localStorage.setItem('brel_walkthrough_dismissed', '1');
    } catch {}
    showToast("You're all set — sales tracking is live!");
  }

  const activeDefaultDomain =
    domains.find((d) => d.status === 'active' && d.isDefault)?.hostname ?? null;

  return (
    <div className="app-layout">
      <header className="mobile-header">
        <div className="mobile-header-brand">
          <BrelWordmark height={20} />
        </div>
        <div className="mobile-header-actions">
          <button
            id="mobile-create-btn"
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setEditingLink(null);
              setBuilderOpen(true);
            }}
          >
            <Plus size={14} /> New Link
          </button>
          <AccountMenu
            user={user}
            authMode={authMode}
            variant="mobile"
            onOpenAccount={setAccountTab}
            onOpenBilling={() => setActivePage('billing')}
            onOpenWalkthrough={() => setWalkthroughOpen(true)}
            onLogout={() => void handleLogout()}
          />
        </div>
      </header>

      <Sidebar
        activePage={activePage}
        onSelectPage={(page) => {
          setActivePage(page);
          if (page === 'engagement') setAnalyticsTab('overview');
        }}
        user={user}
        authMode={authMode}
        billing={billing}
        onOpenAccount={setAccountTab}
        onOpenWalkthrough={() => setWalkthroughOpen(true)}
        onLogout={() => void handleLogout()}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        linkCount={links.length}
      />

      <main className="main-pane">
        <div className="main-surface">
          {activePage === 'links' && (
            <LinksView
              links={links}
              tags={tags}
              folders={folders}
              defaultDomain={activeDefaultDomain}
              shortHost={shortHost}
              displayShortHost={displayShortHost}
              userName={user.name}
              loading={loading}
              onRefresh={loadWorkspaceData}
              onCreateLink={() => {
                setEditingLink(null);
                setBuilderOpen(true);
              }}
              onEditLink={(link) => {
                setEditingLink(link);
                setBuilderOpen(true);
              }}
              onInspectLinkAnalytics={(slug) => {
                setFilters((prev) => ({ ...prev, slug }));
                setAnalyticsTab('overview');
                setActivePage('engagement');
              }}
              onOpenCollections={() => setActivePage('library')}
              onToast={showToast}
            />
          )}

          {activePage === 'domains' && (
            <DomainsView
              domains={domains}
              cnameTarget={cnameTarget}
              plan={billing?.plan ?? 'free'}
              domainLimit={billing?.domainLimit ?? 0}
              onOpenBilling={() => setActivePage('billing')}
              onRequireStepUp={requestStepUp}
              onReload={loadWorkspaceData}
              onToast={showToast}
            />
          )}

          {activePage === 'engagement' && (
            <AnalyticsView
              userName={user.name}
              filters={filters}
              onChangeFilters={setFilters}
              datasetVersion={datasetVersion}
              subView={analyticsTab}
              onChangeSubView={setAnalyticsTab}
              events={events}
              links={links}
              sales={sales}
              folders={folders}
              tags={tags}
              savedViews={savedViews}
              onSavedViewsChanged={setSavedViews}
              initialInspectSlug={initialInspectSlug}
              onConsumedInspectSlug={() => setInitialInspectSlug(null)}
              onOpenDigestSettings={() => setAccountTab('settings')}
              hasActiveDomain={Boolean(activeDefaultDomain)}
              loading={loading}
              showWalkthroughBanner={!walkthroughDismissed}
              walkthroughCompleted={walkthroughCompleted}
              onOpenWalkthrough={() => setWalkthroughOpen(true)}
              onDismissWalkthrough={dismissWalkthrough}
              onOpenDomains={() => setActivePage('domains')}
              onCreateLink={() => {
                setEditingLink(null);
                setBuilderOpen(true);
              }}
              onReload={loadWorkspaceData}
              onToast={showToast}
            />
          )}

          {activePage === 'agents' && (
            <AgentsMcpView
              authMode={authMode}
              agentKeys={agentKeys}
              links={links}
              onRequireStepUp={requestStepUp}
              onReload={loadWorkspaceData}
              onToast={showToast}
            />
          )}

          {activePage === 'conversions' && (
            <ConversionsView
              links={links}
              activeTab={extensionsTab}
              onChangeTab={setExtensionsTab}
              mfaVerified={user.mfaVerified}
              shopifyError={shopifyError}
              onClearShopifyError={() => setShopifyError(null)}
              onRequireStepUp={requestStepUp}
              onReload={loadWorkspaceData}
              onToast={showToast}
            />
          )}

          {activePage === 'billing' && (
            <BillingView
              linkCount={links.length}
              domainCount={domains.length}
              agentKeyCount={agentKeys.length}
              onRequireStepUp={requestStepUp}
              onBillingUpdated={setBilling}
              onToast={showToast}
            />
          )}

          {activePage === 'library' && (
            <LibraryView
              folders={folders}
              tags={tags}
              templates={utmTemplates}
              links={links}
              onBackToLinks={() => setActivePage('links')}
              onReload={loadWorkspaceData}
              onToast={showToast}
            />
          )}
        </div>
      </main>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={`mobile-nav-btn mobile-tab ${activePage === 'engagement' ? 'active' : ''}`}
          onClick={() => setActivePage('engagement')}
        >
          <TrendingUp size={19} strokeWidth={1.8} /> Overview
        </button>
        <button
          type="button"
          className={`mobile-nav-btn mobile-tab ${activePage === 'links' || activePage === 'library' ? 'active' : ''}`}
          onClick={() => setActivePage('links')}
        >
          <Link2 size={19} strokeWidth={1.8} /> Links
        </button>
        <button
          type="button"
          className={`mobile-nav-btn mobile-tab ${activePage === 'domains' ? 'active' : ''}`}
          onClick={() => setActivePage('domains')}
        >
          <Globe size={19} strokeWidth={1.8} /> Domains
        </button>
        <button
          id="mobile-nav-store-btn"
          type="button"
          className={`mobile-nav-btn mobile-tab ${activePage === 'conversions' || activePage === 'billing' ? 'active' : ''}`}
          onClick={() => setActivePage('conversions')}
        >
          <Blocks size={19} strokeWidth={1.8} /> Sales
        </button>
        <button
          type="button"
          className={`mobile-nav-btn mobile-tab ${activePage === 'agents' ? 'active' : ''}`}
          onClick={() => setActivePage('agents')}
        >
          <Bot size={19} strokeWidth={1.8} /> Copilot
        </button>
      </nav>

      <LinkBuilderModal
        open={builderOpen}
        editingLink={editingLink}
        tags={tags}
        folders={folders}
        utmTemplates={utmTemplates}
        defaultDomain={activeDefaultDomain}
        shortHost={shortHost}
        displayShortHost={displayShortHost}
        onClose={() => setBuilderOpen(false)}
        onOpenBilling={() => {
          setBuilderOpen(false);
          setActivePage('billing');
        }}
        onSaved={async (saved, isNew) => {
          setBuilderOpen(false);
          await loadWorkspaceData();
          const info = formatShortLinkDisplay(saved.key, activeDefaultDomain, shortHost, displayShortHost);
          showToast(isNew ? `Created ${info.displayText}` : `Updated ${info.displayText}`);
        }}
        onToast={showToast}
      />

      <SetupWalkthroughModal
        open={walkthroughOpen}
        links={links}
        onClose={() => setWalkthroughOpen(false)}
        onComplete={completeWalkthrough}
        onReload={loadWorkspaceData}
        onToast={showToast}
      />

      <AccountSheet
        openTab={accountTab}
        onChangeTab={setAccountTab}
        onClose={() => setAccountTab(null)}
        user={user}
        authMode={authMode}
        onUserUpdated={setUser}
        onRequireStepUp={requestStepUp}
        onOpenWalkthrough={() => setWalkthroughOpen(true)}
        onOpenBilling={() => setActivePage('billing')}
        onOpenExtensions={(tab) => {
          setExtensionsTab(tab);
          setActivePage('conversions');
        }}
        onOpenAgents={() => setActivePage('agents')}
        onLogout={() => void handleLogout()}
        onToast={showToast}
      />

      <CommandPalette
        open={paletteOpen}
        links={links}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(page, subView) => {
          setActivePage(page);
          if (subView) setAnalyticsTab(subView);
        }}
        onCreateLink={() => {
          setEditingLink(null);
          setBuilderOpen(true);
        }}
        onOpenWalkthrough={() => setWalkthroughOpen(true)}
        onOpenAccount={setAccountTab}
        onInspectLink={(slug) => {
          setFilters((prev) => ({ ...prev, slug }));
          setAnalyticsTab('overview');
          setActivePage('engagement');
        }}
      />

      {stepUpRequest && (
        <MfaGate
          user={user}
          variant="modal"
          reason={stepUpRequest.reason}
          onCancel={() => setStepUpRequest(null)}
          onVerified={(verifiedUser) => {
            setUser(verifiedUser);
            const callback = stepUpRequest.onComplete;
            setStepUpRequest(null);
            if (callback) {
              void callback();
            }
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
