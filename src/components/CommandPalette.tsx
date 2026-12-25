import { useMemo, useState } from 'react';
import {
  BarChart3,
  Compass,
  CreditCard,
  Home,
  Megaphone,
  PlugZap,
  Plus,
  Search,
  Settings,
  Users,
} from 'lucide-react';
import type { ShortLinkRecord } from '../api.js';
import type { AccountTab } from './AccountMenu.js';
import type { NavPage } from './Sidebar.js';

interface CommandPaletteProps {
  open: boolean;
  links: ShortLinkRecord[];
  onClose: () => void;
  onNavigate: (page: NavPage, subView?: 'overview' | 'activity') => void;
  onCreateLink: () => void;
  onOpenWalkthrough?: () => void;
  onOpenAccount?: (tab: AccountTab) => void;
  onInspectLink: (slug: string) => void;
}

export function CommandPalette({
  open,
  links,
  onClose,
  onNavigate,
  onCreateLink,
  onOpenWalkthrough,
  onOpenAccount,
  onInspectLink,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = [
      { id: 'act-create', label: 'Create a new short link', hint: 'C', icon: <Plus size={15} />, run: () => { onClose(); onCreateLink(); } },
      ...(onOpenWalkthrough
        ? [{ id: 'act-guide', label: 'Open Quick Setup Guide', hint: 'Guide', icon: <Compass size={15} />, run: () => { onClose(); onOpenWalkthrough(); } }]
        : []),
      ...(onOpenAccount
        ? [{ id: 'act-settings', label: 'Account & Preferences', hint: 'Account', icon: <Settings size={15} />, run: () => { onClose(); onOpenAccount('settings'); } }]
        : []),
      { id: 'nav-home', label: 'Go to Home', hint: 'Home', icon: <Home size={15} />, run: () => { onNavigate('home', 'overview'); onClose(); } },
      { id: 'nav-partners', label: 'Go to Partners', hint: 'Partners', icon: <Users size={15} />, run: () => { onNavigate('partners'); onClose(); } },
      { id: 'nav-campaigns', label: 'Go to Campaigns', hint: 'Ads & Links', icon: <Megaphone size={15} />, run: () => { onNavigate('campaigns'); onClose(); } },
      { id: 'nav-connections', label: 'Go to Connections', hint: 'Shopify, Stripe, Domains', icon: <PlugZap size={15} />, run: () => { onNavigate('connections'); onClose(); } },
      { id: 'nav-billing', label: 'Go to Plan & Billing', hint: 'Billing', icon: <CreditCard size={15} />, run: () => { onNavigate('billing'); onClose(); } },
      ...links.slice(0, 6).map((l) => ({
        id: `lnk-${l.id}`,
        label: `Sales for ${l.key} (${l.clicks} clicks)`,
        hint: l.url,
        icon: <BarChart3 size={15} />,
        run: () => { onInspectLink(l.key); onClose(); },
      })),
    ];

    return q ? base.filter((i) => `${i.label} ${i.hint}`.toLowerCase().includes(q)) : base;
  }, [query, links, onClose, onCreateLink, onOpenWalkthrough, onOpenAccount, onNavigate, onInspectLink]);

  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="palette-box"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
      >
        <div style={{ display: 'flex', alignItems: 'center', paddingLeft: 16 }}>
          <Search size={16} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
          <input
            autoFocus
            className="palette-input"
            placeholder="Search links or jump to a page…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="palette-list">
          {items.map((item) => (
            <button key={item.id} type="button" className="action-menu-item" onClick={item.run}>
              <span style={{ color: 'var(--ink-muted)', display: 'inline-flex' }}>{item.icon}</span>
              <span style={{ flex: 1, minWidth: 0 }} className="truncate">
                {item.label}
              </span>
              <span className="pill-neutral">{item.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
