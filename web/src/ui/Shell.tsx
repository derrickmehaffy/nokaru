import { NavLink, Outlet, useLocation } from 'react-router';
import { useEffect } from 'react';
import { Icon, Mark, type IconName } from './Icon';

const NAV: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Today', icon: 'today', end: true },
  { to: '/food', label: 'Food', icon: 'food' },
  { to: '/progress', label: 'Progress', icon: 'progress' },
  { to: '/gym', label: 'Gym', icon: 'gym' },
  { to: '/plan', label: 'Plan', icon: 'plan' },
];

/**
 * One layout for every width: bottom tabs on a phone (as the app's cover screen), a rail on a
 * tablet (the app's wide layout), a labelled sidebar on a desktop. CSS picks; the DOM is the same.
 */
export function Shell() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <nav className="nav" aria-label="Main">
        <NavLink to="/" className="nav-brand" aria-label="Nokaru, Today">
          <Mark size={30} />
          <span className="wordmark">Nokaru</span>
        </NavLink>
        <ul className="nav-list">
          {NAV.map((n) => (
            <li key={n.to}>
              <NavLink to={n.to} end={n.end} className="nav-link">
                <span className="pill">
                  <Icon name={n.icon} />
                </span>
                <span className="label">{n.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="nav-extra">
          <NavLink to="/settings" className="nav-link">
            <span className="pill">
              <Icon name="settings" />
            </span>
            <span className="label">Settings</span>
          </NavLink>
        </div>
      </nav>
      <main id="main" className="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
