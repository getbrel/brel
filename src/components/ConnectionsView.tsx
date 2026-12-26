import { Bot, CreditCard, Globe, Layers, Megaphone, ShoppingBag } from 'lucide-react';
import type {
  AgentKeyRecord,
  AuthMode,
  CustomDomainRecord,
  ShortLinkRecord,
} from '../api.js';
import { AdSyncView } from './AdSyncView.js';
import { AgentsMcpView } from './AgentsMcpView.js';
import { ConversionsView, type ExtensionTab } from './ConversionsView.js';
import { DomainsView } from './DomainsView.js';

export type ConnectionsSubTab = 'overview' | 'shopify' | 'stripe' | 'ads' | 'domains' | 'agent';

interface ConnectionsViewProps {
  activeTab: ConnectionsSubTab;
  onChangeTab: (tab: ConnectionsSubTab) => void;
  links: ShortLinkRecord[];
  domains: CustomDomainRecord[];
  cnameTarget: string;
  plan: 'free' | 'pro' | 'studio';
  domainLimit: number;
  authMode: AuthMode;
  agentKeys: AgentKeyRecord[];
  mfaVerified: boolean;
  shopifyError: { message: string; ref?: string } | null;
  onClearShopifyError: () => void;
  onOpenBilling: () => void;
  onRequireStepUp: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const TABS: ReadonlyArray<{ key: ConnectionsSubTab; label: string; icon: typeof Layers }> = [
  { key: 'overview', label: 'Overview', icon: Layers },
  { key: 'shopify', label: 'Shopify', icon: ShoppingBag },
  { key: 'stripe', label: 'Stripe', icon: CreditCard },
  { key: 'ads', label: 'Ad Sync', icon: Megaphone },
  { key: 'domains', label: 'Domains', icon: Globe },
  { key: 'agent', label: 'AI Agent', icon: Bot },
];

export function ConnectionsView({
  activeTab,
  onChangeTab,
  links,
  domains,
  cnameTarget,
  plan,
  domainLimit,
  authMode,
  agentKeys,
  mfaVerified,
  shopifyError,
  onClearShopifyError,
  onOpenBilling,
  onRequireStepUp,
  onReload,
  onToast,
}: ConnectionsViewProps) {
  const isStoreTab = activeTab === 'overview' || activeTab === 'shopify' || activeTab === 'stripe';

  return (
    <div className="v2-hub">
      <div className="v2-hub-tabs" role="tablist" aria-label="Connections sections">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              id={`conn-tab-${t.key}`}
              type="button"
              role="tab"
              aria-selected={activeTab === t.key}
              className={`v2-hub-tab ${activeTab === t.key ? 'active' : ''}`}
              onClick={() => onChangeTab(t.key)}
            >
              <Icon size={14} aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {isStoreTab && (
        <ConversionsView
          links={links}
          activeTab={activeTab as ExtensionTab}
          onChangeTab={(next) => onChangeTab(next)}
          embedded
          mfaVerified={mfaVerified}
          shopifyError={shopifyError}
          onClearShopifyError={onClearShopifyError}
          onRequireStepUp={onRequireStepUp}
          onReload={onReload}
          onToast={onToast}
        />
      )}

      {activeTab === 'ads' && (
        <AdSyncView
          plan={plan}
          mfaVerified={mfaVerified}
          onOpenBilling={onOpenBilling}
          onRequireStepUp={onRequireStepUp}
          onToast={onToast}
        />
      )}

      {activeTab === 'domains' && (
        <DomainsView
          domains={domains}
          cnameTarget={cnameTarget}
          plan={plan}
          domainLimit={domainLimit}
          onOpenBilling={onOpenBilling}
          onRequireStepUp={onRequireStepUp}
          onReload={onReload}
          onToast={onToast}
        />
      )}

      {activeTab === 'agent' && (
        <AgentsMcpView
          authMode={authMode}
          agentKeys={agentKeys}
          links={links}
          onRequireStepUp={onRequireStepUp}
          onReload={onReload}
          onToast={onToast}
        />
      )}
    </div>
  );
}
