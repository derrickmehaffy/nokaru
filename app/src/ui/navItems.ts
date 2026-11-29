// The four top-level destinations, shared by the bottom tabs and the rail.
export const NAV_ITEMS = [
  { name: 'index', href: '/', label: 'Today', icon: 'today' },
  { name: 'move', href: '/move', label: 'Move', icon: 'directions_walk' },
  { name: 'progress', href: '/progress', label: 'Progress', icon: 'monitoring' },
  { name: 'recipes', href: '/recipes', label: 'Recipes', icon: 'menu_book' },
] as const;

export type NavItem = (typeof NAV_ITEMS)[number];

/** Rail instead of bottom tabs from this width (dp) up. */
export const WIDE_BREAKPOINT = 600;

/** Which destination a pathname belongs to; unknown paths fall back to Today. */
export function activeNavName(pathname: string): NavItem['name'] {
  const seg = pathname.split('/').filter(Boolean)[0];
  return NAV_ITEMS.find((i) => i.name === seg)?.name ?? 'index';
}
