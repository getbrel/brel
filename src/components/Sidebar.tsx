import {
  Home,
  Megaphone,
  PlugZap,
  Search,
  Users,
} from 'lucide-react';
import type { AuthMode, BillingStatusResponse, SessionUser } from '../api.js';
import { AccountMenu, type AccountTab } from './AccountMenu.js';
import { BrelWordmark } from './BrelMark.js';

export type NavPage =
  | 'home'
  | 'partners'
  | 'campaigns'
  | 'connections'
  | 'billing';

interface SidebarProps {
  activePage: NavPage;
  onSelectPage: (page: NavPage) => void;
  user: SessionUser;
  authMode: AuthMode;
  billing: BillingStatusResponse | null;
  onOpenAccount: (tab: AccountTab) => void;
  onOpenWalkthrough: () => void;
  onLogout: () => void;
  onOpenCommandPalette: () => void;
  linkCount: number;
  partnerCount?: number;
}

export function Sidebar({
  activePage,
  onSelectPage,
  user,
  authMode,
  billing,
  onOpenAccount,
  onOpenWalkthrough,
  onLogout,
  onOpenCommandPalette,
  linkCount,
  partnerCount = 0,
}: SidebarProps) {
  const plan = billing?.plan ?? 'free';
  const isTrialing = billing?.status === 'trialing';
  const planLabel =
    plan === 'studio'
      ? isTrialing
        ? 'Studio Trial'
        : 'Studio Plan'
      : plan === 'pro'
        ? isTrialing
          ? 'Pro Trial'
          : 'Pro Plan'
        : 'No active trial';

  return (
    <aside className="sidebar-shell" aria-label="Main navigation">
      <div className="sidebar-scroll-body">
        <div className="sidebar-brand-row">
          <button
            type="button"
            className="sidebar-brand-btn"
            onClick={() => onSelectPage('home')}
          >
            <BrelWordmark height={21} />
          </button>

          <button
            type="button"
            className="icon-btn icon-btn-muted"
            aria-label="Quick search"
            title="Quick Jump (⌘K)"
            onClick={onOpenCommandPalette}
          >
            <Search size={15} />
          </button>
        </div>

        <nav className="nav-section">
          <button
            id="nav-home-btn"
            type="button"
            className={`nav-item ${activePage === 'home' ? 'active' : ''}`}
            onClick={() => onSelectPage('home')}
          >
            <span className="nav-item-left">
              <Home size={15} />
              Home
            </span>
          </button>

          <button
            id="nav-partners-btn"
            type="button"
            className={`nav-item ${activePage === 'partners' ? 'active' : ''}`}
            onClick={() => onSelectPage('partners')}
          >
            <span className="nav-item-left">
              <Users size={15} />
              Partners
            </span>
            {partnerCount > 0 && <span className="nav-pill">{partnerCount}</span>}
          </button>

          <button
            id="nav-campaigns-btn"
            type="button"
            className={`nav-item ${activePage === 'campaigns' ? 'active' : ''}`}
            onClick={() => onSelectPage('campaigns')}
          >
            <span className="nav-item-left">
              <Megaphone size={15} />
              Campaigns
            </span>
            <span className="nav-pill">{linkCount}</span>
          </button>

          <button
            id="nav-connections-btn"
            type="button"
            className={`nav-item ${activePage === 'connections' ? 'active' : ''}`}
            onClick={() => onSelectPage('connections')}
          >
            <span className="nav-item-left">
              <PlugZap size={15} />
              Connections
            </span>
          </button>
        </nav>
      </div>

      <div className="sidebar-footer">
        <button
          id="nav-billing-btn"
          type="button"
          className="sidebar-plan-card"
          onClick={() => onSelectPage('billing')}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <strong style={{ fontSize: 12.5 }}>{planLabel}</strong>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--emerald-ink)' }}>
              {plan === 'free' ? 'Start 14 day trial →' : 'Manage'}
            </span>
          </div>
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
            {plan === 'free' ? 'Pay $0 today to go live' : `${linkCount} links active`}
          </span>
        </button>

        <AccountMenu
          user={user}
          authMode={authMode}
          variant="sidebar"
          onOpenAccount={onOpenAccount}
          onOpenBilling={() => onSelectPage('billing')}
          onOpenWalkthrough={onOpenWalkthrough}
          onLogout={onLogout}
        />
      </div>
    </aside>
  );
}
