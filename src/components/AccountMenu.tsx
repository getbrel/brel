import { useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  Compass,
  CreditCard,
  HelpCircle,
  LogOut,
  Settings,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { AuthMode, SessionUser } from '../api.js';

export type AccountTab = 'profile' | 'settings' | 'help';

interface AccountMenuProps {
  user: SessionUser;
  authMode: AuthMode;
  variant: 'mobile' | 'sidebar';
  onOpenAccount: (tab: AccountTab) => void;
  onOpenBilling?: () => void;
  onOpenWalkthrough: () => void;
  onLogout: () => void;
}

function getInitials(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  }
  const source = words[0] || email || 'U';
  return source.slice(0, 2).toUpperCase();
}

export function AccountMenu({
  user,
  authMode,
  variant,
  onOpenAccount,
  onOpenBilling,
  onOpenWalkthrough,
  onLogout,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const initials = getInitials(user.name, user.email);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={anchorRef} className="menu-anchor" style={variant === 'sidebar' ? { width: '100%' } : undefined}>
      {variant === 'mobile' ? (
        <button
          id="profile-menu-btn"
          type="button"
          className="profile-avatar-btn"
          aria-label="Account menu"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="profile-avatar-circle">{initials}</span>
        </button>
      ) : (
        <button
          id="sidebar-profile-btn"
          type="button"
          className="sidebar-profile-trigger"
          aria-label="Account menu"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
            <span className="profile-avatar-circle">{initials}</span>
            <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <span className="truncate" style={{ fontSize: 13, fontWeight: 600, lineHeight: '17px' }}>
                {user.name}
              </span>
              <span className="truncate" style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: '15px' }}>
                {user.email}
              </span>
            </span>
          </span>
          <ChevronUp
            size={14}
            style={{
              color: 'var(--ink-muted)',
              flexShrink: 0,
              transform: open ? 'rotate(180deg)' : undefined,
              transition: 'transform 0.14s ease',
            }}
          />
        </button>
      )}

      {open && (
        <div
          className={`action-menu account-menu ${variant === 'sidebar' ? 'account-menu-up' : ''}`}
          role="menu"
          aria-label="Account options"
        >
          <div className="account-menu-header">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong className="truncate" style={{ fontSize: 13.5 }}>
                {user.name}
              </strong>
              {(authMode === 'cloudflare-access' || user.mfaEnrolled) && (
                <span className="pill-yes">
                  <ShieldCheck size={10} /> Protected
                </span>
              )}
            </div>
            <span className="truncate" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {user.email}
            </span>
          </div>

          <div className="account-menu-divider" />

          <button
            type="button"
            className="action-menu-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenAccount('profile');
            }}
          >
            <User size={15} />
            <span>Profile &amp; Security</span>
          </button>

          {onOpenBilling && (
            <button
              type="button"
              className="action-menu-item"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenBilling();
              }}
            >
              <CreditCard size={15} />
              <span>Plan &amp; Billing</span>
            </button>
          )}

          <button
            type="button"
            className="action-menu-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenAccount('settings');
            }}
          >
            <Settings size={15} />
            <span>Preferences</span>
          </button>

          <button
            type="button"
            className="action-menu-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenAccount('help');
            }}
          >
            <HelpCircle size={15} />
            <span>Help</span>
          </button>

          <button
            type="button"
            className="action-menu-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenWalkthrough();
            }}
          >
            <Compass size={15} style={{ color: 'var(--emerald-ink)' }} />
            <span>Quick Setup Guide</span>
          </button>

          <div className="account-menu-divider" />

          <button
            type="button"
            className="action-menu-item danger"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <LogOut size={15} />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
}
