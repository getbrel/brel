import {
  Blocks,
  Bot,
  Globe,
  Link2,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { AuthMode, BillingStatusResponse, SessionUser } from '../api.js';
import { AccountMenu, type AccountTab } from './AccountMenu.js';
import { BrelMark } from './BrelMark.js';

export type NavPage =
  | 'links'
  | 'domains'
  | 'engagement'
  | 'conversions'
  | 'agents'
  | 'billing'
  | 'library';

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
}: SidebarProps) {
  const plan = billing?.plan ?? 'free';
  const linkLimit = billing?.linkLimit ?? (plan === 'free' ? 25 : null);
  const planLabel = plan === 'studio' ? 'Studio' : plan === 'pro' ? 'Pro' : 'Free';
  const usagePct = linkLimit ? Math.min(100, Math.round((linkCount / linkLimit) * 100)) : 100;

  return (
    <aside className="sidebar-shell" aria-label="Main navigation">
      <div className="sidebar-scroll-body">
        <div className="sidebar-brand-row">
          <button
            type="button"
            className="sidebar-brand-btn"
            onClick={() => onSelectPage('engagement')}
          >
            <BrelMark size={24} />
            <span>Brel</span>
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

        <div className="ws-picker">
          <span className="ws-avatar">{user.name.slice(0, 2).toUpperCase()}</span>
          <div className="ws-identity">
            <span className="truncate" style={{ fontSize: 13, fontWeight: 600 }}>
              {user.name}
            </span>
            <span
              className={user.mfaEnrolled ? 'pill-yes' : 'pill-neutral'}
              title={
                user.mfaEnrolled
                  ? '2-step protection is ready'
                  : '2-step protection kicks in on sensitive actions'
              }
            >
              <ShieldCheck size={11} />
              {user.mfaEnrolled ? 'Protected' : 'Step-up ready'}
            </span>
          </div>
        </div>

        <nav className="nav-section">
          <button
            type="button"
            className={`nav-item ${activePage === 'engagement' ? 'active' : ''}`}
            onClick={() => onSelectPage('engagement')}
          >
            <span className="nav-item-left">
              <TrendingUp size={15} />
              Overview
            </span>
          </button>

          <button
            id="nav-links-btn"
            type="button"
            className={`nav-item ${activePage === 'links' || activePage === 'library' ? 'active' : ''}`}
            onClick={() => onSelectPage('links')}
          >
            <span className="nav-item-left">
              <Link2 size={15} />
              Links
            </span>
            <span className="nav-pill">{linkCount}</span>
          </button>

          <button
            id="nav-domains-btn"
            type="button"
            className={`nav-item ${activePage === 'domains' ? 'active' : ''}`}
            onClick={() => onSelectPage('domains')}
          >
            <span className="nav-item-left">
              <Globe size={15} />
              Domains
            </span>
          </button>

          <button
            id="nav-store-btn"
            type="button"
            className={`nav-item ${activePage === 'conversions' ? 'active' : ''}`}
            onClick={() => onSelectPage('conversions')}
          >
            <span className="nav-item-left">
              <Blocks size={15} />
              Sales
            </span>
          </button>

          <button
            id="nav-copilot-btn"
            type="button"
            className={`nav-item ${activePage === 'agents' ? 'active' : ''}`}
            onClick={() => onSelectPage('agents')}
          >
            <span className="nav-item-left">
              <Bot size={15} />
              Copilot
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
            <strong style={{ fontSize: 12.5 }}>{planLabel} Plan</strong>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--emerald-ink)' }}>
              {plan === 'free' ? 'Upgrade →' : 'Manage'}
            </span>
          </div>
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
            {linkLimit ? `${linkCount}/${linkLimit} links used` : `${linkCount} links · Unlimited`}
          </span>
          {linkLimit && (
            <div className="sidebar-plan-bar" aria-hidden="true">
              <div className="sidebar-plan-fill" style={{ width: `${usagePct}%` }} />
            </div>
          )}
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
