import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { Recipe } from '@nokaru/shared';

import { apiFetch } from '@/api/client';
import { Button, TextLink } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { runGuarded } from '@/data/sync';
import { useFoodProfileRowShown } from '@/features/foodProfile/FoodProfileRow';
import { rankerOf, type Suit } from '@/features/foodProfile/ranking';
import { refreshFoodProfile, useShownFoodProfile } from '@/features/foodProfile/store';
import { mealsForDay } from '@/data/queries';
import { dailyTargets, groupThousands, totals } from '@/features/today/logic';
import { useLocalDate } from '@/features/today/useTodayData';
import { UsualsScreen } from '@/features/usuals/UsualsScreen';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { fitOf, fitText, type Left } from './logic';
import { isMine } from './mine/data';
import { IMPORT_COPY } from './import/copy';
import { useRecipeImportOn, useRecipeImportPhotoOn } from './import/use';
import { useMyRecipes, useMyRecipesOn } from './mine/use';
import { useFavoriteIds, useHiddenIds } from './prefs';
import { refreshRecipes, useRecipes } from './store';
import { FILL_COPY } from './fill/copy';
import { BROWSE_COPY } from './browse/copy';
import { CLAUDE_COPY } from './copy';
import { FiltersSheet, RemovableChip } from './browse/FiltersSheet';
import { useMadeCounts } from './browse/made';
import { activeFilters, browse, defaultSort, freesMost, matches, MEALS, sheetCount, SORTS, sortLabel, timeLabel, type BrowseContext, type SortKey } from './browse/model';
import { PopMenu } from './browse/PopMenu';
import { useBrowse } from './browse/store';

/** What is left today: the day's targets less what is logged. Null without a profile basis. */
export function useLeftToday(): Left | null {
  const db = useDb();
  const profile = useProfile((s) => s.profile);
  const tz = profile?.timezone ?? deviceTimeZone();
  const localDate = useLocalDate(tz);
  const meals = useLive(() => mealsForDay(db, localDate), [db, localDate], ['meal_entries']);
  const targets = profile ? dailyTargets(profile, localDate) : null;
  if (!targets) return null;
  const sum = totals(meals);
  return { calories: Math.round(targets.calories - sum.calories), proteinG: Math.round((targets.proteinG - sum.proteinG) * 10) / 10 };
}

type Segment = 'recipes' | 'usuals';

/** Scrolled past this, the cover's header folds away; back above `EXPAND_AT_DP`, it returns (no flicker in between). */
export const COLLAPSE_AT_DP = 48;
export const EXPAND_AT_DP = 8;

/** The Recipes tab (REC-01): the recipe library, and My usuals beside it. */
export function RecipesScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const [segment, setSegment] = useState<Segment>('recipes');
  // The cover (deep dive #9): the title and tabs fold away once the list scrolls, so at large text
  // the recipes get the screen. Back at the top they return. Unfolded there's room: they stay.
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const [scrolled, setScrolled] = useState(false);
  const collapsed = scrolled && !wide && segment === 'recipes';
  const mineOn = useMyRecipesOn();
  const importOn = useRecipeImportOn();
  const importPhotoOn = useRecipeImportPhotoOn();
  // New recipe and Import live in the header's ⋯ (they took two full-width rows above the list)
  const more =
    segment === 'recipes' && mineOn ? (
      <PopMenu
        testID="recipes-more"
        label={BROWSE_COPY.more}
        items={[
          { key: 'new', icon: 'add', title: 'New recipe', onPress: () => router.push('/recipe/new' as Href) },
          ...(importOn ? [{ key: 'import', icon: importPhotoOn ? 'photo_camera' : 'link', title: IMPORT_COPY.entry, onPress: () => router.push('/recipe/import' as Href) }] : []),
        ]}
        trigger={({ open, ref, expanded }) => (
          <Pressable
            ref={ref}
            testID="recipes-more-button"
            accessibilityRole="button"
            accessibilityLabel={BROWSE_COPY.more}
            accessibilityState={{ expanded }}
            onPress={open}
            style={styles.iconButton}
          >
            <Icon name="more_horiz" color={t.muted} />
          </Pressable>
        )}
      />
    ) : undefined;
  return (
    <View testID="recipes" style={{ flex: 1, backgroundColor: t.bg }}>
      {collapsed ? null : <ScreenHeader title={segment === 'recipes' ? 'Recipes' : 'My usuals'} right={more} />}
      <View testID="recipes-tabs" accessibilityRole="tablist" style={[styles.segments, { backgroundColor: t.surface2 }, collapsed && styles.hidden]}>
        {(['recipes', 'usuals'] as const).map((s) => {
          const on = segment === s;
          return (
            <Pressable
              key={s}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={s === 'recipes' ? 'Recipes' : 'My usuals'}
              onPress={() => setSegment(s)}
              style={[styles.segment, on ? { backgroundColor: t.accent } : null]}
            >
              <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{s === 'recipes' ? 'Recipes' : 'My usuals'}</Text>
            </Pressable>
          );
        })}
      </View>
      {segment === 'recipes' ? <RecipeLibrary mineOn={mineOn} onScrolled={setScrolled} /> : <UsualsScreen embedded />}
    </View>
  );
}

function RecipeLibrary({ mineOn, onScrolled }: { mineOn: boolean; onScrolled: (scrolled: boolean) => void }) {
  const { t } = useTheme();
  const router = useRouter();
  const { recipes: library, loading, paging, incomplete, failed, fetchedAt } = useRecipes();
  // Your own recipes beside the library (user-recipes.md), when the server has them
  const mine = useMyRecipes();
  const recipes = useMemo(() => (mine.length > 0 ? [...library, ...mine] : library), [library, mine]);
  const left = useLeftToday();
  const favorites = useFavoriteIds();
  const hidden = useHiddenIds();
  const made = useMadeCounts();
  const { query, filters, sort: chosenSort, setQuery, setFilters, clearFilters, setSort } = useBrowse();
  const [sheetOpen, setSheetOpen] = useState(false);
  const filtersRef = useRef<ComponentRef<typeof View>>(null);
  const scrolledRef = useRef(false);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const next = scrolledRef.current ? y > EXPAND_AT_DP : y > COLLAPSE_AT_DP;
    if (next !== scrolledRef.current) {
      scrolledRef.current = next;
      onScrolled(next);
    }
  };
  // Leaving the tab (My usuals) shows the header again
  useEffect(() => () => onScrolled(false), [onScrolled]);
  useEffect(() => {
    void refreshRecipes();
  }, []);
  // The food profile (food-profile.md §5): only with the server's flag and the eating-disorder setting off
  const profileOn = useFoodProfileRowShown();
  const profile = useShownFoodProfile();
  const ranker = useMemo(() => (profileOn ? rankerOf(profile) : null), [profileOn, profile]);
  useEffect(() => {
    if (profileOn) void runGuarded(apiFetch, (g) => refreshFoodProfile(g)).catch(() => undefined);
  }, [profileOn]);

  // "Suits you" needs a profile that ranks, "Best fit" needs targets; a remembered one falls back
  const fallback = defaultSort(!!left);
  const sort: SortKey =
    chosenSort === 'suits' && !ranker ? fallback : chosenSort === 'bestFit' && !left ? 'protein' : (chosenSort ?? (ranker ? 'suits' : fallback));
  const ctx: BrowseContext = useMemo(
    () => ({ left, favourites: new Set(favorites), made, isMine: (r: Recipe) => isMine(r), suit: sort === 'suits' ? ranker : null }),
    [left, favorites, made, sort, ranker],
  );
  // "Not for me" recipes are left out (Settings brings them back)
  const visible = useMemo(() => (hidden.length > 0 ? recipes.filter((r) => !hidden.includes(r.documentId)) : recipes), [recipes, hidden]);
  const shown = useMemo(() => browse(visible, filters, query, sort, ctx), [visible, filters, query, sort, ctx]);
  // Recipes "Suits you" leaves out that the search and filters would show: said, never silent
  const leftOut = useMemo(
    () => (ctx.suit ? visible.filter((r) => ranker!(r).out && matches(r, filters, query, { ...ctx, suit: null })).length : 0),
    [ctx, ranker, visible, filters, query],
  );
  const active = activeFilters(filters, query);
  const applied = active.filter((a) => !a.quick && !a.search);
  const onCount = sheetCount(filters);

  const toggle = <K extends keyof typeof filters>(key: K, value: (typeof filters)[K]) => setFilters((f) => ({ ...f, [key]: value }));
  const has = <T,>(list: readonly T[], v: T) => list.includes(v);
  const flip = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const mealsOn = filters.meals;
  const mealChip = mealsOn.length === 0 ? BROWSE_COPY.meal : mealsOn.length === 1 ? MEALS.find((m) => m.tag === mealsOn[0])!.label : `${BROWSE_COPY.meal} · ${mealsOn.length}`;
  const sortItems = SORTS.filter((s) => (s.key !== 'bestFit' || left) && (s.key !== 'suits' || ranker)).map((s) => ({ key: s.key, title: s.label, checked: s.key === sort, onPress: () => setSort(s.key) }));

  /** "No recipes match …", with the one removal that brings back the most, and Clear filters. */
  const noMatch = () => {
    const best = freesMost(visible, filters, query, ctx);
    return (
      <View testID="recipes-no-match" style={{ gap: 8 }}>
        <Text accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
          {BROWSE_COPY.noMatch(active.map((a) => a.label))}
        </Text>
        {best ? (
          <Button
            variant="secondary"
            title={best.search ? BROWSE_COPY.remove(best.label) : BROWSE_COPY.removeQuoted(best.label)}
            onPress={() => (best.search ? setQuery('') : setFilters((f) => best.remove(f)))}
          />
        ) : null}
        {active.some((a) => !a.search) ? <TextLink title={BROWSE_COPY.clear} onPress={clearFilters} /> : null}
      </View>
    );
  };

  const header = (
    <View style={styles.header}>
      {left ? (
        <Text testID="recipes-left" style={[caption, { color: t.muted }]}>
          {left.calories > 0
            ? `${groupThousands(left.calories)} kcal and ${Math.max(0, Math.round(left.proteinG))} g protein left today`
            : `Today's calories are used up${left.proteinG > 0 ? ` · ${Math.round(left.proteinG)} g protein left` : ''}`}
        </Text>
      ) : null}
      {/* Pick foods, and Nokaru sizes them to what's left (protein first): only with calories left */}
      {left && left.calories > 0 ? <Button variant="secondary" title={FILL_COPY.entry} onPress={() => router.push('/fill' as Href)} /> : null}

      {/* Search and Filters share a row; at large text Filters wraps under the field */}
      <View style={styles.searchRow}>
        <View style={[styles.searchBox, { borderColor: t.inputBorder, backgroundColor: t.surface2 }]}>
          <Icon name="search" size={20} color={t.muted} />
          <TextInput
            testID="recipes-search"
            accessibilityLabel={BROWSE_COPY.searchLabel}
            placeholder={BROWSE_COPY.searchPlaceholder}
            placeholderTextColor={t.muted}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            autoCorrect={false}
            style={[styles.searchInput, { color: t.text }]}
          />
          {query ? (
            <Pressable testID="recipes-search-clear" accessibilityRole="button" accessibilityLabel={BROWSE_COPY.clearSearch} onPress={() => setQuery('')} style={styles.clearButton}>
              <Icon name="close" size={20} color={t.muted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          ref={filtersRef}
          testID="recipes-filters"
          accessibilityRole="button"
          accessibilityLabel={BROWSE_COPY.filtersLabel(onCount)}
          onPress={() => setSheetOpen(true)}
          style={[styles.filtersButton, { backgroundColor: onCount > 0 ? t.accent : t.surface2 }]}
        >
          <Icon name="tune" size={20} color={onCount > 0 ? t.onAccent : t.text} />
          <Text style={[label, { fontFamily: fonts.body600, color: onCount > 0 ? t.onAccent : t.text }]}>
            {onCount > 0 ? `${BROWSE_COPY.filters} · ${onCount}` : BROWSE_COPY.filters}
          </Text>
        </Pressable>
      </View>

      {/* One row that scrolls sideways, at any text size (R2). Favourites first (deep dive #9); the row
          runs to the screen's edges, so a chip cut at the edge and the scrollbar show there's more */}
      <ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar style={styles.quickRow} contentContainerStyle={styles.quick} testID="recipes-quick">
        <Chip label="Favourites" on={has(filters.mine, 'favourites')} onPress={() => toggle('mine', flip(filters.mine, 'favourites'))} />
        {left ? <Chip label="Fits today" on={filters.fitsToday} onPress={() => toggle('fitsToday', !filters.fitsToday)} /> : null}
        <Chip label="High protein" on={filters.highProtein} onPress={() => toggle('highProtein', !filters.highProtein)} />
        <Chip label={timeLabel(30)} on={filters.time === 30} onPress={() => toggle('time', filters.time === 30 ? null : 30)} />
        <PopMenu
          testID="recipes-meal-menu"
          label={BROWSE_COPY.mealMenu}
          kind="checkbox"
          align="left"
          items={MEALS.map((m) => ({ key: m.tag, title: m.label, checked: has(mealsOn, m.tag), onPress: () => toggle('meals', flip(mealsOn, m.tag)) }))}
          trigger={({ open, ref, expanded }) => (
            <Chip
              ref={ref}
              testID="recipes-meal"
              label={mealChip}
              spoken={mealsOn.length > 0 ? `${BROWSE_COPY.meal}, ${mealsOn.map((m) => MEALS.find((x) => x.tag === m)!.label).join(', ')}` : BROWSE_COPY.meal}
              on={mealsOn.length > 0}
              menu
              expanded={expanded}
              onPress={open}
            />
          )}
        />
        <Chip label="Made before" on={has(filters.mine, 'madeBefore')} onPress={() => toggle('mine', flip(filters.mine, 'madeBefore'))} />
        <Chip label="Meal prep" on={has(filters.goodFor, 'meal-prep')} onPress={() => toggle('goodFor', flip(filters.goodFor, 'meal-prep'))} />
      </ScrollView>

      {visible.length > 0 ? (
        <View style={styles.status}>
          <Text testID="recipes-count" accessibilityLiveRegion="polite" style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
            {BROWSE_COPY.count(shown.length)}
          </Text>
          <PopMenu
            testID="recipes-sort-menu"
            label={BROWSE_COPY.sortMenu}
            kind="radio"
            align="left"
            items={sortItems}
            trigger={({ open, ref, expanded }) => (
              <Pressable
                ref={ref}
                testID="recipes-sort"
                accessibilityRole="button"
                accessibilityLabel={BROWSE_COPY.sortLabel(sortLabel(sort))}
                accessibilityState={{ expanded }}
                onPress={open}
                style={styles.sortButton}
              >
                <Text style={[label, { color: t.accent, fontFamily: fonts.body600, flexShrink: 1 }]}>{BROWSE_COPY.sortLine(sortLabel(sort))}</Text>
                <Icon name="expand_more" size={20} color={t.accent} />
              </Pressable>
            )}
          />
        </View>
      ) : null}

      {leftOut > 0 ? (
        <Text testID="recipes-left-out" style={[caption, { color: t.muted }]}>
          {BROWSE_COPY.leftOut(leftOut)}
        </Text>
      ) : null}

      {applied.length > 0 ? (
        <View testID="recipes-applied" style={styles.applied}>
          {applied.map((a) => (
            <RemovableChip key={a.key} label={a.label} removeLabel={BROWSE_COPY.remove(a.label)} onRemove={() => setFilters((f) => a.remove(f))} />
          ))}
          <TextLink title={BROWSE_COPY.clear} onPress={clearFilters} />
        </View>
      ) : null}

      {visible.length > 0 ? (
        // The card's top: the list's rows follow inside the same card
        <View style={[styles.cardTop, { backgroundColor: t.surface }]}>
          {failed && fetchedAt ? <Text style={[caption, { color: t.muted }]}>{"Couldn't refresh · showing recipes saved on this phone"}</Text> : null}
          {incomplete && !loading ? (
            // A first run that lost the connection partway: say the list is partial and offer the rest
            <View testID="recipes-incomplete" style={{ gap: 8 }}>
              <Text accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
                Only some recipes loaded.
              </Text>
              <Button variant="secondary" title="Load the rest" onPress={() => void refreshRecipes({ force: true })} />
            </View>
          ) : null}
          {shown.length === 0 ? noMatch() : null}
        </View>
      ) : null}
    </View>
  );

  const empty = (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      {loading ? (
        <Text style={[body, { color: t.muted }]}>Loading recipes…</Text>
      ) : (
        <>
          <Text style={[body, { color: t.text }]}>
            {failed && recipes.length === 0
              ? "Couldn't load the recipes."
              : recipes.length > 0
                ? 'Every recipe is hidden. Bring them back in Settings.'
                : 'No recipes yet.'}
          </Text>
          {recipes.length === 0 ? <Button variant="secondary" title="Try again" onPress={() => void refreshRecipes({ force: true })} /> : null}
        </>
      )}
    </View>
  );

  return (
    <>
      {/* Windowed: rows render as the list scrolls, so a library of hundreds stays light */}
      <FlatList
        testID="recipes-list"
        data={visible.length > 0 ? shown : []}
        keyExtractor={(r) => r.documentId}
        renderItem={({ item }) => (
          <RecipeRow recipe={item} left={left} favorite={favorites.includes(item.documentId)} made={made.get(item.documentId)?.count ?? 0} suit={ranker?.(item) ?? null} />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={visible.length === 0 ? empty : undefined}
        ListFooterComponent={
          visible.length > 0 ? (
            // The card's bottom; while a first read is still fetching pages, a line keeps its place
            <View style={[styles.cardBottom, { backgroundColor: t.surface }]}>
              {paging ? (
                <Text testID="recipes-paging" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
                  Loading more recipes…
                </Text>
              ) : null}
            </View>
          ) : undefined
        }
        onScroll={onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        initialNumToRender={12}
        windowSize={7}
      />
      {/* Screen level, never inside the list (COMMON §3) */}
      <FiltersSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        filters={filters}
        onChange={(f) => setFilters(f)}
        count={shown.length}
        mineOn={mineOn}
        returnFocusRef={filtersRef}
      />
    </>
  );
}

function RecipeRow({ recipe: r, left, favorite: fav, made, suit }: { recipe: Recipe; left: Left | null; favorite: boolean; made: number; suit: Suit | null }) {
  const { t } = useTheme();
  const router = useRouter();
  const own = isMine(r) ? r.mine : null;
  const known = !own || own.numbers;
  // Only the exception (deep dive #9): "Fits" on every row said nothing
  const fitted = left && known ? fitOf(r, left) : null;
  const fit = fitted && !fitted.fits ? fitText(fitted) : null;
  const numbers = known
    ? `${r.prepMinutes} min · ${groupThousands(r.caloriesPerServing)} kcal · ${Math.round(r.proteinPerServing)} g protein`
    : `${r.prepMinutes} min · ${own?.synced ? 'Add calories' : 'Calories when online'}`;
  const madeText = made > 0 ? BROWSE_COPY.made(made) : null;
  const extra = [fit, madeText].filter(Boolean).join(' · ');
  // A loved or liked protein, nothing lowering it: a line, never a score (food-profile.md §5)
  const likes = suit && suit.liked && !suit.lower && !suit.out ? BROWSE_COPY.matchesYou : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${r.title}${own ? ', your recipe' : ''}${own?.byClaude ? `, ${CLAUDE_COPY.addedByLabel}` : ''}${fav ? ', favorite' : ''}, ${numbers}${known ? ' a serving' : ''}${fit ? `, ${fit}` : ''}${made > 0 ? `, made ${made} ${made === 1 ? 'time' : 'times'}` : ''}${likes ? `, ${likes}` : ''}`}
      onPress={() => router.push(`/recipe/${r.documentId}` as Href)}
      style={[styles.row, { backgroundColor: t.surface }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={[styles.title, { color: t.text }]}>
          {r.title}
        </Text>
        {own ? <Text style={[caption, { color: t.accent }]}>{own.byClaude ? `Your recipe · ${CLAUDE_COPY.addedBy}` : 'Your recipe'}</Text> : null}
        <Text style={[caption, { color: t.muted }]}>{numbers}</Text>
        {extra ? <Text style={[caption, { color: t.text }]}>{extra}</Text> : null}
        {likes ? (
          <Text testID={`recipe-likes-${r.documentId}`} style={[caption, { color: t.accent }]}>
            {likes}
          </Text>
        ) : null}
      </View>
      {fav ? <Icon name="star" filled size={20} color={t.accent} /> : null}
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

const Chip = ({
  ref,
  label: text,
  spoken,
  on,
  menu,
  expanded,
  testID,
  onPress,
}: {
  ref?: React.Ref<ComponentRef<typeof View>>;
  label: string;
  spoken?: string;
  on: boolean;
  /** Opens a menu (Meal ▾) rather than toggling. */
  menu?: boolean;
  expanded?: boolean;
  testID?: string;
  onPress: () => void;
}) => {
  const { t } = useTheme();
  return (
    <Pressable
      ref={ref}
      testID={testID}
      accessibilityRole={menu ? 'button' : 'checkbox'}
      accessibilityState={menu ? { expanded: !!expanded } : { checked: on }}
      accessibilityLabel={spoken ?? text}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: on ? t.accent : t.surface2 }]}
    >
      {on && !menu ? <Icon name="check" size={16} color={t.onAccent} /> : null}
      <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{text}</Text>
      {menu ? <Icon name="expand_more" size={18} color={on ? t.onAccent : t.text} /> : null}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  segments: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 4, borderRadius: radii.md, padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 48, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  iconButton: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 12 },
  searchRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  searchBox: { flexGrow: 1, flexShrink: 1, flexBasis: 180, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingLeft: 12 },
  searchInput: { ...body, flex: 1, minHeight: 48, paddingVertical: 0 },
  clearButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  filtersButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full },
  quickRow: { marginHorizontal: -16 },
  quick: { gap: 8, paddingHorizontal: 16, paddingBottom: 6 },
  hidden: { display: 'none' },
  // No "·" between count and sort: when the sort wraps under the count, a dot was left hanging
  status: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16 },
  sortButton: { flexDirection: 'row', alignItems: 'center', minHeight: 48, flexShrink: 1 },
  applied: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full },
  card: { borderRadius: radii.lg, padding: 16, gap: 4, marginTop: 12 },
  cardTop: { marginTop: 0, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, paddingHorizontal: 16, paddingTop: 16, gap: 4 },
  cardBottom: { borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg, paddingHorizontal: 16, paddingBottom: 16, minHeight: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 72, paddingVertical: 8, paddingHorizontal: 16 },
  title: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20 },
});
