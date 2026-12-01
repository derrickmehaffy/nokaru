/**
 * "What it looks like ↗" (owner decision, in place of pictures): a DuckDuckGo image search per
 * exercise. Security's checks: a constant https base on exactly duckduckgo.com, a fixed committed
 * query per id encoded whole into `q` (never user, workout or gym data), and the system browser
 * through Linking.openURL (no WebView, nothing fetched in the app).
 */
import fs from 'node:fs';
import path from 'node:path';

import { Linking } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { EQUIPMENT_DATA, EXERCISE_LIBRARY } from '@nokaru/shared';
import { MACHINE_NAMES } from '../imageSearch';
import { IMAGE_QUERIES, IMAGE_SEARCH_HOST, imageSearchUrl, MACHINE_QUERIES, machineSearchUrl, openImageSearch, openMachineSearch, searchUrl } from '../imageSearch';
import { ImageSearchLink } from '../ImageSearchLink';

it('every one of the 34 library exercises has a non-empty fixed query, and nothing else does', () => {
  const lib = EXERCISE_LIBRARY as unknown as { exercises: unknown; cardio: unknown; accessory: unknown };
  const ids = new Set<string>();
  const walk = (n: unknown) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      if (typeof o.id === 'string' && typeof o.name === 'string') ids.add(o.id);
      Object.values(o).forEach(walk);
    }
  };
  walk([lib.exercises, lib.cardio, lib.accessory]);
  expect(ids.size).toBe(34);
  expect(Object.keys(IMAGE_QUERIES).sort()).toEqual([...ids].sort());
  for (const [id, q] of Object.entries(IMAGE_QUERIES)) {
    // Plain words only: no numbers (weights), no punctuation that could carry anything else
    expect([id, /^[a-z][a-z -]*[a-z]$/.test(q)]).toEqual([id, true]);
  }
  expect(Object.isFrozen(IMAGE_QUERIES)).toBe(true);
});

it('the URL is https on exactly duckduckgo.com, images only, with the query encoded whole into q', () => {
  for (const id of Object.keys(IMAGE_QUERIES)) {
    const url = imageSearchUrl(id)!;
    const u = new URL(url);
    expect([u.protocol, u.host, u.pathname]).toEqual(['https:', IMAGE_SEARCH_HOST, '/']);
    expect(IMAGE_SEARCH_HOST).toBe('duckduckgo.com');
    expect([...u.searchParams.keys()]).toEqual(['q', 'iax', 'ia']);
    expect(u.searchParams.get('q')).toBe(IMAGE_QUERIES[id]);
    expect(url).toBe(`https://duckduckgo.com/?q=${encodeURIComponent(IMAGE_QUERIES[id])}&iax=images&ia=images`);
  }
  expect(imageSearchUrl('no-such-id')).toBeNull();
  expect(imageSearchUrl('__proto__')).toBeNull();
});

it('a query with &, #, a newline or a URL stays inside q', () => {
  const nasty = 'a&ia=web#frag\nhttps://evil.example/?x=1 b';
  const u = new URL(searchUrl(nasty));
  expect([u.protocol, u.host, u.hash]).toEqual(['https:', 'duckduckgo.com', '']);
  expect([...u.searchParams.keys()]).toEqual(['q', 'iax', 'ia']);
  expect(u.searchParams.get('q')).toBe(nasty);
  expect(u.searchParams.get('ia')).toBe('images');
});

it('opens the system browser with that URL, and nothing for an unknown id', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    openImageSearch('lat-pulldown');
    expect(open).toHaveBeenCalledWith('https://duckduckgo.com/?q=lat%20pulldown%20machine&iax=images&ia=images');
    openImageSearch('nope');
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    open.mockRestore();
  }
});

it('the link: "What it looks like ↗", underlined, a 48 dp target, spoken as "Search images of {exercise}, opens browser"', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    await render(
      <ThemeProvider>
        <ImageSearchLink exerciseId="seated-leg-curl" name="Seated leg curl" testID="look" />
      </ThemeProvider>,
    );
    const link = screen.getByRole('link', { name: 'Search images of Seated leg curl, opens browser' });
    expect(link).toHaveTextContent('What it looks like ↗');
    await fireEvent.press(link);
    expect(open).toHaveBeenCalledWith(imageSearchUrl('seated-leg-curl'));
    await screen.unmount();
    await render(
      <ThemeProvider>
        <ImageSearchLink exerciseId="nope" name="Nope" testID="look" />
      </ThemeProvider>,
    );
    expect(screen.queryByTestId('look')).toBeNull();
  } finally {
    open.mockRestore();
  }
});

it('no WebView, fetch or other network use: only Linking.openURL', () => {
  for (const f of ['imageSearch.ts', 'ImageSearchLink.tsx']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    expect([f, /WebView|fetch\(|XMLHttpRequest|expo-web-browser|<Image/.test(src)]).toEqual([f, false]);
  }
});

it("the cardio cards' machines: every machine in the shared cardio preference has a fixed query, opened the same way", () => {
  const prefs = (EQUIPMENT_DATA as unknown as { cardioPreference: Record<string, string[]> }).cardioPreference;
  const machines = [...new Set(Object.values(prefs).flat())].sort();
  expect(Object.keys(MACHINE_QUERIES).sort()).toEqual(machines);
  expect(Object.isFrozen(MACHINE_QUERIES)).toBe(true);
  for (const m of machines) {
    expect([m, /^[a-z][a-z -]*[a-z]$/.test(MACHINE_QUERIES[m])]).toEqual([m, true]);
    const u = new URL(machineSearchUrl(m)!);
    expect([u.protocol, u.host, u.searchParams.get('q')]).toEqual(['https:', 'duckduckgo.com', MACHINE_QUERIES[m]]);
  }
  expect(machineSearchUrl('rowing-machine')).toBeNull();
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    openMachineSearch('elliptical');
    expect(open).toHaveBeenCalledWith('https://duckduckgo.com/?q=elliptical%20trainer%20machine&iax=images&ia=images');
  } finally {
    open.mockRestore();
  }
});

it("a cardio link is spoken by its machine's name, never the card's whole line (QA on #243)", async () => {
  expect(Object.keys(MACHINE_NAMES).sort()).toEqual(Object.keys(MACHINE_QUERIES).sort());
  await render(
    <ThemeProvider>
      <ImageSearchLink machine="brisk-walk-or-march" name="Warm-up · 5 min brisk walk, marching or seated marching" testID="look" />
    </ThemeProvider>,
  );
  expect(screen.getByTestId('look').props.accessibilityLabel).toBe('Search images of brisk walking, opens browser');
  await screen.unmount();
  await render(
    <ThemeProvider>
      <ImageSearchLink machine="bike" name="Warm-up · 5 min easy bike" testID="look" />
    </ThemeProvider>,
  );
  expect(screen.getByTestId('look').props.accessibilityLabel).toBe('Search images of exercise bike, opens browser');
});
