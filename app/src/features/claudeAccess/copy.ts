/** Settings › Claude access copy (house plain style; Settings-inner mockup). */
export const claudeCopy = {
  title: 'Claude access',
  'row.title': 'Claude',
  'row.sub': 'Connected apps and data sharing',
  'sharing.title': 'Let apps I connect read my data',
  'sharing.sub': 'Turning this off disconnects every app at once.',
  // The same list as the consent screen (server end-users-mcp copy 'consent.read') and docs/mcp-connect.md
  'readOnly': 'Apps you connect can read your food log, calories and protein, weight and trend, gym sessions, steps and targets. They can’t change anything.',
  // M7: once the server sends per-area access, apps may write where the user allowed it
  'perArea': 'Apps you connect can read your data, and log or change meals, weigh-ins and days off only where you allow it below.',
  // With water writes on the server (app-config mcpWater, #578): the same line naming water
  'perArea.water': 'Apps you connect can read your data, and log or change meals, weigh-ins, water and days off only where you allow it below.',
  // With the Recipes area on the server (app-config mcpRecipesArea, #627): recipes named as read only
  'perArea.recipes': 'Apps you connect can read your data, your recipes too, and log or change meals, weigh-ins and days off only where you allow it below.',
  'perArea.recipes.water': 'Apps you connect can read your data, your recipes too, and log or change meals, weigh-ins, water and days off only where you allow it below.',
  // With recipe writes on the server too (app-config mcpRecipes, #650): your own recipes in the change list
  'perArea.recipesWrite': 'Apps you connect can read your data, and log or change meals, weigh-ins, days off and your own recipes only where you allow it below.',
  'perArea.recipesWrite.water': 'Apps you connect can read your data, and log or change meals, weigh-ins, water, days off and your own recipes only where you allow it below.',
  'apps.title': 'Connected apps',
  'app.connected': 'Connected {date}',
  'app.lastUsed': 'Last used {when}',
  'app.notUsed': 'Not used yet',
  'app.verified': 'Verified app',
  'app.health': 'Includes Health Connect data',
  'app.disconnect': 'Disconnect',
  'app.disconnect.spoken': 'Disconnect {name}',
  // App copy, PM-approved: the server says the connector is off (app-config connectorUrl: null)
  'connector.off': "The Claude connector isn't available on this server yet",
  'all.disconnect': 'Disconnect all',
  'empty.title': 'No apps connected',
  'empty.body': 'To connect Claude, add Nokaru as a custom connector in Claude’s settings, with this address:',
  // App copy, PM-approved: the line above the "not available" note, when the connector is off
  'empty.body.off': 'You can connect Claude once the server turns the connector on.',
  'empty.link': 'How to connect Claude',
  'confirm.one.title': 'Disconnect {name}?',
  'confirm.one.body': 'It loses access right away. Your other apps keep working.',
  'confirm.all.title': 'Disconnect every app?',
  'confirm.all.body': 'They all lose access right away. You can connect again any time.',
  'confirm.off.title': 'Stop sharing with connected apps?',
  'confirm.off.body': 'Every connected app loses access right away. You can turn this on again any time.',
  'confirm.cancel': 'Cancel',
  'confirm.off': 'Stop sharing',
  'error.load': 'Can’t load your connected apps right now.',
  'error.save': 'That didn’t go through. Try again.',
  retry: 'Try again',
} as const;

export const cfmt = (key: keyof typeof claudeCopy, vars: Record<string, string>): string =>
  claudeCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');

/** The connector guide: a constant (docs/mcp-connect.md on GitHub), never server data. */
export const CONNECT_GUIDE_URL = 'https://github.com/derrickmehaffy/nokaru/blob/main/docs/mcp-connect.md';
/** The MCP endpoint's path on the user's own server. */
export const MCP_PATH = '/api/fitness/mcp';

/** "Nov 28" */
export function shortDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(d);
}

/** "just now", "5 min ago", "2 h ago", "3 days ago", or the date past a week. */
/**
 * A host as shown on screen: a zero-width space after each "." and "-" so a long host wraps there
 * at large text, not mid-word ("mcp-inspector.exampl/e"). Display only: labels for TalkBack keep the plain host.
 */
export const breakableHost = (host: string): string => host.replace(/([.-])/g, '$1\u200B');

export function relativeWhen(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86_400);
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  return shortDay(iso);
}
