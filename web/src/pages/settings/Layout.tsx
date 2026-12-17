import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { Icon, type IconName } from '../../ui/Icon';
import { useAppConfig, useMe, useRows } from '../../data/store';
import { useTheme } from '../../theme';
import { computedTargets } from './targetsLogic';
import { group } from './common';
import { addedLiftsCopy } from './AddedLifts';

type SectionKey = 'profile' | 'targets' | 'appearance' | 'gyms' | 'added-lifts' | 'food-profile' | 'hidden-recipes' | 'claude' | 'account';
interface SectionLink {
  key: SectionKey;
  to: string;
  label: string;
  sub: string;
  icon: IconName;
}

const THEME_WORD = { dark: 'Dark', light: 'Light', system: 'Match this device' } as const;

/** The sections, grouped as the app groups them, each with a one-line summary of what's set. */
function useSections(): { title: string; items: SectionLink[] }[] {
  const me = useMe().data;
  const cfg = useAppConfig();
  const { pref } = useTheme();
  const gyms = useRows('gyms');
  const kept = useRows('kept-lifts');
  const p = me?.profile ?? null;
  const t = p ? computedTargets(p) : null;
  const hidden = p?.hiddenRecipes?.length ?? 0;
  const foodProfile = cfg.foodProfile === true && p?.eatingDisorderSafe !== true;
  const groups: { title: string; items: (SectionLink | null)[] }[] = [
    {
      title: 'You',
      items: [
        { key: 'profile', to: '/settings/profile', label: 'Profile', sub: 'Height, birth date, weights and units', icon: 'user' },
        { key: 'targets', to: '/settings/targets', label: 'Daily targets', sub: t ? `${group(t.calories)} kcal · ${t.proteinG} g protein` : 'Calories, protein, steps and water', icon: 'progress' },
        { key: 'appearance', to: '/settings/appearance', label: 'Appearance', sub: THEME_WORD[pref], icon: pref === 'light' ? 'sun' : 'moon' },
      ],
    },
    {
      title: 'Food',
      items: [
        foodProfile ? { key: 'food-profile', to: '/settings/food-profile', label: 'Food you like', sub: 'Ten quick questions, all optional', icon: 'food' } : null,
        { key: 'hidden-recipes', to: '/settings/hidden-recipes', label: 'Hidden recipes', sub: hidden === 0 ? 'None hidden' : `${hidden} hidden · restore them here`, icon: 'recipes' },
      ],
    },
    {
      title: 'Gym',
      items: [
        { key: 'gyms', to: '/settings/gyms', label: 'My gyms', sub: gyms.length === 0 ? 'No gyms yet' : `${gyms.length} ${gyms.length === 1 ? 'gym' : 'gyms'}`, icon: 'gym' },
        cfg.liftLibrary === true ? { key: 'added-lifts', to: '/settings/added-lifts', label: addedLiftsCopy.title, sub: addedLiftsCopy.rowSub(kept.length), icon: 'plus' } : null,
      ],
    },
    { title: 'Connections', items: [{ key: 'claude', to: '/settings/claude', label: 'Claude', sub: 'Connected apps and data sharing', icon: 'link' }] },
    { title: 'Account', items: [{ key: 'account', to: '/settings/account', label: 'Account', sub: me ? me.user.email : 'Email and sign out', icon: 'logout' }] },
  ];
  return groups.map((g) => ({ title: g.title, items: g.items.filter((x): x is SectionLink => x !== null) }));
}

/**
 * Settings: on a desktop, the sections on the left and the chosen one on the right; below 1024px,
 * /settings is the list and each section is its own page with a way back.
 */
export function SettingsLayout() {
  const pathname = useLocation({ select: (l) => l.pathname });
  const atIndex = pathname === '/settings' || pathname === '/settings/';
  const sections = useSections();
  const me = useMe().data;
  return (
    <div className={`set-layout${atIndex ? ' at-index' : ''}`}>
      <div className="set-aside">
        {atIndex ? <h1 className="set-aside-title">Settings</h1> : <p className="set-aside-title">Settings</p>}
        {me ? (
          <Link to="/settings/profile" className="set-me">
            <span className="set-avatar num" aria-hidden="true">
              {(me.user.name || me.user.email).trim().charAt(0).toUpperCase() || '?'}
            </span>
            <span className="set-me-text">
              <span className="set-me-name">{me.user.name || 'No name'}</span>
              <span className="set-me-email">{me.user.email}</span>
            </span>
          </Link>
        ) : null}
        <nav aria-label="Settings">
          {sections.map((g) => (
            <div key={g.title} className="set-nav-group">
              <h2 className="set-nav-title">{g.title}</h2>
              <ul className="set-nav">
                {g.items.map((s) => (
                  <li key={s.key}>
                    <Link to={s.to} className="set-nav-link">
                      <span className="set-nav-icon">
                        <Icon name={s.icon} size={20} />
                      </span>
                      <span className="set-nav-text">
                        <span className="set-nav-label">{s.label}</span>
                        <span className="set-nav-sub">{s.sub}</span>
                      </span>
                      <span className="set-nav-chev">
                        <Icon name="chevron" size={18} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="set-content">
        {atIndex ? null : (
          <Link to="/settings" className="set-back">
            <Icon name="back" size={18} />
            Settings
          </Link>
        )}
        <Outlet />
      </div>
    </div>
  );
}

/** /settings on a desktop: what's set, at a glance, each linking to its section. */
export function SettingsOverview() {
  const sections = useSections().flatMap((g) => g.items);
  return (
    <div className="set-overview">
      <h2 className="t-title">At a glance</h2>
      <p className="muted set-lede">What’s set now. Pick a section here or on the left.</p>
      <ul className="set-tiles">
        {sections.map((s) => (
          <li key={s.key}>
            <Link to={s.to} className="set-tile">
              <span className="set-nav-icon">
                <Icon name={s.icon} size={20} />
              </span>
              <span className="set-nav-text">
                <span className="set-nav-label">{s.label}</span>
                <span className="set-nav-sub">{s.sub}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
