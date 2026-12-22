import { useMemo, useState } from 'react';
import {
  BarChart3,
  Bot,
  Compass,
  CreditCard,
  FolderHeart,
  Globe,
  Link2,
  Plus,
  Search,
  Settings,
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
      { id: 'nav-engagement', label: 'Go to Overview', hint: 'Overview', icon: <BarChart3 size={15} />, run: () => { onNavigate('engagement', 'overview'); onClose(); } },
      { id: 'nav-links', label: 'Go to Links', hint: 'Links', icon: <Link2 size={15} />, run: () => { onNavigate('links'); onClose(); } },
      { id: 'nav-domains', label: 'Go to Domains', hint: 'Domains', icon: <Globe size={15} />, run: () => { onNavigate('domains'); onClose(); } },
      { id: 'nav-sales', label: 'Go to Sales (Shopify & Stripe)', hint: 'Sales', icon: <CreditCard size={15} />, run: () => { onNavigate('conversions'); onClose(); } },
      { id: 'nav-agents', label: 'Go to Copilot', hint: 'Copilot', icon: <Bot size={15} />, run: () => { onNavigate('agents'); onClose(); } },
      { id: 'nav-billing', label: 'Go to Plan & Billing', hint: 'Billing', icon: <CreditCard size={15} />, run: () => { onNavigate('billing'); onClose(); } },
      { id: 'nav-library', label: 'Manage Folders & Labels', hint: 'Folders', icon: <FolderHeart size={15} />, run: () => { onNavigate('library'); onClose(); } },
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
