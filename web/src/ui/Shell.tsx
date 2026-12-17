import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useLoadState, useMe } from '../data/store';
import { Icon, Mark, type IconName } from './Icon';
import { Loading } from './kit';
import { SignIn } from './SignIn';
import { CommandPalette, openPalette } from './CommandPalette';

const NAV: { to: string; label: string; icon: IconName; end?: boolean; phone?: boolean }[] = [
  { to: '/', label: 'Today', icon: 'today', end: true, phone: true },
  { to: '/food', label: 'Food', icon: 'food', phone: true },
  { to: '/recipes', label: 'Recipes', icon: 'recipes' },
  { to: '/move', label: 'Move', icon: 'move', phone: true },
  { to: '/plans', label: 'Plans', icon: 'plan' },
  { to: '/history', label: 'History', icon: 'history' },
  { to: '/progress', label: 'Progress', icon: 'progress', phone: true },
];

/**
 * One layout for every width: bottom tabs on a phone (Today, Food, Move, Progress, Settings; Recipes
 * and History are reached from Food and Progress), a rail on a tablet, a labelled sidebar on a
 * desktop. CSS picks; the DOM is the same.
 */
export function Shell() {
  const pathname = useLocation({ select: (l) => l.pathname });
  const { status, error, retry } = useLoadState();
  const me = useMe().data;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  if (status === 'loading') {
    return (
      <main id="main" className="main gate">
        <Loading label="Loading your data" />
      </main>
    );
  }
  if (status === 'signed-out') return <SignIn />;
  if (status === 'error') {
    return (
      <main id="main" className="main gate">
        <div className="gate-box">
          <h1>Can’t load your data</h1>
          <p className="muted">{error}</p>
          <button type="button" className="btn btn-primary" onClick={retry}>
            Try again
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <nav className="nav" aria-label="Main">
        <Link to="/" className="nav-brand" aria-label="Nokaru, Today">
          <Mark size={30} />
          <span className="wordmark">Nokaru</span>
        </Link>
        <ul className="nav-list">
          {NAV.map((n) => (
            <li key={n.to} className={n.phone ? undefined : 'nav-wide-only'}>
              <Link to={n.to} activeOptions={{ exact: Boolean(n.end) }} className="nav-link">
                <span className="pill">
                  <Icon name={n.icon} />
                </span>
                <span className="label">{n.label}</span>
              </Link>
            </li>
          ))}
          <li className="nav-phone-only">
            <Link to="/settings" className="nav-link">
              <span className="pill">
                <Icon name="settings" />
              </span>
              <span className="label">Settings</span>
            </Link>
          </li>
        </ul>
        <div className="nav-extra">
          <button type="button" className="nav-link nav-search" onClick={openPalette} aria-keyshortcuts="Control+K Meta+K">
            <span className="pill">
              <Icon name="search" />
            </span>
            <span className="label">Search or log</span>
          </button>
          <Link to="/settings" className="nav-link">
            <span className="pill">
              <Icon name="settings" />
            </span>
            <span className="label">Settings</span>
          </Link>
          {me ? (
            <p className="nav-account" title={me.user.email}>
              <Icon name="user" size={16} />
              <span>{me.user.name || me.user.email}</span>
            </p>
          ) : null}
        </div>
      </nav>
      <button type="button" className="icon-btn palette-fab" onClick={openPalette} aria-label="Search or log">
        <Icon name="search" size={20} />
      </button>
      <main id="main" className="main" tabIndex={-1}>
        <Outlet />
      </main>
      <CommandPalette />
    </div>
  );
}
