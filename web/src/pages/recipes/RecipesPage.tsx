/**
 * `/recipes`: the shared library and your own recipes together (REC-01, user-recipes.md), with the
 * app's search, filters, sorts, favourites and "Not for me". Desktop: a filter sidebar beside a grid
 * of cards. Tablet and phone: the filters in a panel, a grid or a list.
 */
import { useId, useMemo, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Button, ButtonLink, Empty, Loading, Panel, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { useAllRecipes, useImportFlags, useLeftToday, useMadeCounts, useMineOn, usePrefs, useRanker } from './data';
import {
  activeFilters,
  browse,
  defaultSort,
  freesMost,
  GOOD_FOR,
  groupThousands,
  KCAL_BANDS,
  matches,
  MEALS,
  MINE_KEYS,
  PROTEIN_MINS,
  proteinLabel,
  SORTS,
  timeLabel,
  TIMES,
  type BrowseContext,
  type BrowseFilters,
  type R,
  type SortKey,
} from './logic';
import { CheckPill, RadioPill, RecipeCard, RemovableChip, WordList } from './parts';
import { filtersOf, NO_SEARCH, searchOf } from './search';

const flip = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function RecipesPage() {
  const search = useSearch({ from: '/recipes' });
  const navigate = useNavigate({ from: '/recipes' });
  const toast = useToast();
  const { recipes, loading, error, retry } = useAllRecipes();
  const mineOn = useMineOn();
  const importFlags = useImportFlags();
  const left = useLeftToday();
  const made = useMadeCounts();
  const prefs = usePrefs();
  const ranker = useRanker();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);

  const filters = useMemo(() => filtersOf(search), [search]);
  const query = search.q ?? '';
  const fallback = defaultSort(!!left);
  const chosen = search.sort;
  const sort: SortKey = chosen === 'suits' && !ranker ? fallback : chosen === 'bestFit' && !left ? 'protein' : (chosen ?? (ranker ? 'suits' : fallback));

  const set = (f: BrowseFilters, q = query, s: SortKey | undefined = chosen) => void navigate({ search: searchOf(f, q, s), replace: true });
  const setF = (patch: Partial<BrowseFilters>) => set({ ...filters, ...patch });

  const favSet = useMemo(() => new Set(prefs.favourites), [prefs.favourites]);
  const ctx: BrowseContext = useMemo(() => ({ left, favourites: favSet, made, suit: sort === 'suits' ? ranker : null }), [left, favSet, made, sort, ranker]);
  const hiddenSet = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  const visible = useMemo(() => (hiddenSet.size ? recipes.filter((r) => !hiddenSet.has(r.documentId)) : recipes), [recipes, hiddenSet]);
  const shown = useMemo(() => browse(visible, filters, query, sort, ctx), [visible, filters, query, sort, ctx]);
  const leftOut = useMemo(() => (ctx.suit ? visible.filter((r) => ranker!(r).out && matches(r, filters, query, { ...ctx, suit: null })).length : 0), [ctx, ranker, visible, filters, query]);
  const active = activeFilters(filters, query);
  const onCount = active.filter((a) => !a.search).length;
  const hiddenRecipes = useMemo(() => prefs.hidden.map((id) => ({ id, r: recipes.find((x) => x.documentId === id) ?? null })), [prefs.hidden, recipes]);

  const star = (r: R) => {
    const was = favSet.has(r.documentId);
    prefs.toggleFavourite(r.documentId).then(
      () => toast.toast(was ? `${r.title} removed from favourites` : `${r.title} added to favourites`),
      (e) => toast.fail(e),
    );
  };
  const bringBack = (id: string, title: string) =>
    prefs.restore(id).then(
      () => toast.toast(`${title} is back in Recipes`),
      (e) => toast.fail(e),
    );

  const sub = left ? (
    left.calories > 0 ? (
      <>
        <span className="num">{groupThousands(left.calories)}</span> kcal and <span className="num">{Math.max(0, Math.round(left.proteinG))}</span> g protein left today
      </>
    ) : (
      `Today's calories are used up${left.proteinG > 0 ? ` · ${Math.round(left.proteinG)} g protein left` : ''}`
    )
  ) : undefined;

  const filterControls = (
    <FilterControls
      filters={filters}
      setF={setF}
      hasLeft={!!left}
      mineOn={mineOn}
      hiddenCount={prefs.hidden.length}
      onHidden={() => {
        setFiltersOpen(false);
        setHiddenOpen(true);
      }}
      onClear={() => set(NO_SEARCH_FILTERS)}
      anyOn={onCount > 0}
    />
  );

  return (
    <div className="rx-page">
      <PageHead
        title="Recipes"
        sub={sub}
        actions={
          mineOn ? (
            <>
              {importFlags.url || importFlags.photo ? (
                <ButtonLinkWithSearch to="/recipes/new" importing icon="download">
                  Import a recipe
                </ButtonLinkWithSearch>
              ) : null}
              <ButtonLink to="/recipes/new" tone="primary" icon="plus">
                New recipe
              </ButtonLink>
            </>
          ) : null
        }
      />
      <div className="rx-browse">
        <aside className="rx-side" aria-label="Filter recipes">
          {filterControls}
        </aside>
        <section className="rx-results" aria-label="Recipes">
          <div className="rx-searchrow" role="search">
            <div className="rx-searchbox">
              <Icon name="search" size={18} />
              <label htmlFor="rx-q" className="sr-only">
                Search recipes
              </label>
              <input
                id="rx-q"
                type="search"
                className="rx-q"
                placeholder="Search recipes or ingredients"
                value={query}
                maxLength={80}
                onChange={(e) => set(filters, e.target.value)}
                autoComplete="off"
              />
            </div>
            <Button className="rx-filters-btn" onClick={() => setFiltersOpen(true)} aria-haspopup="dialog" aria-label={onCount ? `Filters, ${onCount} on` : 'Filters'} tone={onCount ? 'primary' : 'quiet'}>
              {onCount ? `Filters · ${onCount}` : 'Filters'}
            </Button>
          </div>

          <div className="rx-quick" role="group" aria-label="Quick filters">
            <CheckPill label="Favourites" checked={filters.mine.includes('favourites')} onChange={() => setF({ mine: flip(filters.mine, 'favourites') })} />
            {left ? <CheckPill label="Fits today" checked={filters.fitsToday} onChange={(v) => setF({ fitsToday: v })} /> : null}
            <CheckPill label="High protein" checked={filters.highProtein} onChange={(v) => setF({ highProtein: v })} />
            <CheckPill label={timeLabel(30)} checked={filters.time === 30} onChange={(v) => setF({ time: v ? 30 : null })} />
            <CheckPill label="Made before" checked={filters.mine.includes('madeBefore')} onChange={() => setF({ mine: flip(filters.mine, 'madeBefore') })} />
          </div>

          <div className="rx-status">
            <p className="rx-count" aria-live="polite">
              {loading ? 'Loading recipes…' : `${shown.length.toLocaleString('en-US')} ${shown.length === 1 ? 'recipe' : 'recipes'}`}
            </p>
            <label className="rx-sort">
              <span>Sort</span>
              <select className="input" value={sort} onChange={(e) => set(filters, query, e.target.value as SortKey)}>
                {SORTS.filter((s) => (s.key !== 'bestFit' || left) && (s.key !== 'suits' || ranker)).map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {active.length ? (
            <div className="rx-applied">
              {active.map((a) => (
                <RemovableChip key={a.key} label={a.label} onRemove={() => (a.search ? set(filters, '') : set(a.remove(filters)))} />
              ))}
              {onCount ? (
                <Button tone="ghost" onClick={() => set(NO_SEARCH_FILTERS)}>
                  Clear filters
                </Button>
              ) : null}
            </div>
          ) : null}
          {leftOut > 0 ? <p className="muted rx-note">{`${leftOut.toLocaleString('en-US')} left out by your food answers`}</p> : null}

          {loading ? (
            <Loading label="Loading recipes" />
          ) : error && recipes.length === 0 ? (
            <Empty title="Couldn’t load the recipes." action={<Button onClick={retry}>Try again</Button>}>
              Check the local server is running.
            </Empty>
          ) : visible.length === 0 ? (
            <Empty title={recipes.length ? 'Every recipe is hidden.' : 'No recipes yet.'} action={recipes.length ? <Button onClick={() => setHiddenOpen(true)}>Hidden recipes</Button> : undefined} />
          ) : shown.length === 0 ? (
            <NoMatch visible={visible} filters={filters} query={query} ctx={ctx} labels={active.map((a) => a.label)} set={set} />
          ) : (
            <ul className="rx-grid" aria-label="Recipe list">
              {shown.map((r) => (
                <RecipeCard
                  key={r.documentId}
                  r={r}
                  left={left}
                  favourite={favSet.has(r.documentId)}
                  made={made.get(r.documentId)?.count ?? 0}
                  suit={ranker?.(r) ?? null}
                  onStar={() => star(r)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      <Panel
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filter recipes"
        footer={
          <Button tone="primary" onClick={() => setFiltersOpen(false)}>
            {`Show ${shown.length.toLocaleString('en-US')} ${shown.length === 1 ? 'recipe' : 'recipes'}`}
          </Button>
        }
      >
        {filterControls}
      </Panel>

      <Panel open={hiddenOpen} onClose={() => setHiddenOpen(false)} title="Hidden recipes">
        {hiddenRecipes.length === 0 ? (
          <p className="muted">Nothing hidden. “Not for me” on a recipe’s page hides it from the list.</p>
        ) : (
          <>
            <p className="muted">Recipes you marked “Not for me”. Bring one back to see it in the list again.</p>
            <ul className="list">
              {hiddenRecipes.map(({ id, r }) => (
                <li key={id}>
                  <span className="main-col">{r ? r.title : 'A recipe no longer in the library'}</span>
                  <Button onClick={() => void bringBack(id, r?.title ?? 'The recipe')}>Show again</Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}

const NO_SEARCH_FILTERS = filtersOf(NO_SEARCH);

/** Import goes to the new-recipe page with its import panel open. */
function ButtonLinkWithSearch({ to, importing, icon, children }: { to: '/recipes/new'; importing: boolean; icon: 'download'; children: string }) {
  const navigate = useNavigate();
  return (
    <Button icon={icon} onClick={() => void navigate({ to, search: importing ? { import: 1 } : {} })}>
      {children}
    </Button>
  );
}

function NoMatch({ visible, filters, query, ctx, labels, set }: { visible: R[]; filters: BrowseFilters; query: string; ctx: BrowseContext; labels: string[]; set: (f: BrowseFilters, q?: string) => void }) {
  const best = freesMost(visible, filters, query, ctx);
  return (
    <div className="empty-state">
      <h3>{`No recipes match ${labels.join(' · ')}.`}</h3>
      <div className="rx-row">
        {best ? <Button onClick={() => (best.search ? set(filters, '') : set(best.remove(filters)))}>{best.search ? `Remove ${best.label}` : `Remove “${best.label}”`}</Button> : null}
        {labels.length ? (
          <Button tone="ghost" onClick={() => set(NO_SEARCH_FILTERS, '')}>
            Clear all
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function FilterControls({
  filters: f,
  setF,
  hasLeft,
  mineOn,
  hiddenCount,
  onHidden,
  onClear,
  anyOn,
}: {
  filters: BrowseFilters;
  setF: (p: Partial<BrowseFilters>) => void;
  hasLeft: boolean;
  mineOn: boolean;
  hiddenCount: number;
  onHidden: () => void;
  onClear: () => void;
  anyOn: boolean;
}) {
  const n = useId();
  return (
    <div className="rx-filters">
      <fieldset className="rx-group">
        <legend className="rx-group-label">Meal</legend>
        <div className="rx-pills">
          {MEALS.map((m) => (
            <CheckPill key={m.tag} label={m.label} checked={f.meals.includes(m.tag)} onChange={() => setF({ meals: flip(f.meals, m.tag) })} />
          ))}
        </div>
      </fieldset>
      <fieldset className="rx-group">
        <legend className="rx-group-label">For you</legend>
        <div className="rx-pills">
          {MINE_KEYS.filter((m) => m.key !== 'mine' || mineOn).map((m) => (
            <CheckPill key={m.key} label={m.label} checked={f.mine.includes(m.key)} onChange={() => setF({ mine: flip(f.mine, m.key) })} />
          ))}
          {hasLeft ? <CheckPill label="Fits today" checked={f.fitsToday} onChange={(v) => setF({ fitsToday: v })} /> : null}
        </div>
      </fieldset>
      <fieldset className="rx-group">
        <legend className="rx-group-label">Time</legend>
        <div className="rx-pills">
          <RadioPill name={`${n}-time`} label="Any" checked={f.time === null} onChange={() => setF({ time: null })} />
          {TIMES.map((t) => (
            <RadioPill key={t} name={`${n}-time`} label={timeLabel(t)} checked={f.time === t} onChange={() => setF({ time: t })} />
          ))}
        </div>
      </fieldset>
      <fieldset className="rx-group">
        <legend className="rx-group-label">Calories per serving</legend>
        <div className="rx-pills">
          {KCAL_BANDS.map((b) => (
            <CheckPill key={b.band} label={b.label} checked={f.kcal.includes(b.band)} onChange={() => setF({ kcal: flip(f.kcal, b.band) })} />
          ))}
        </div>
      </fieldset>
      <fieldset className="rx-group">
        <legend className="rx-group-label">Protein per serving</legend>
        <div className="rx-pills">
          <RadioPill name={`${n}-protein`} label="Any" checked={f.protein === null} onChange={() => setF({ protein: null })} />
          {PROTEIN_MINS.map((p) => (
            <RadioPill key={p} name={`${n}-protein`} label={proteinLabel(p)} checked={f.protein === p} onChange={() => setF({ protein: p })} />
          ))}
        </div>
        <CheckPill label="High protein" hint="8 g or more per 100 kcal" checked={f.highProtein} onChange={(v) => setF({ highProtein: v })} />
        <p className="field-hint">High protein: 8 g or more per 100 kcal.</p>
      </fieldset>
      <WordList label="Includes" placeholder="Add an ingredient" words={f.includes} onChange={(w) => setF({ includes: w })} />
      <WordList label="Leave out" placeholder="Leave out an ingredient" words={f.leaveOut} onChange={(w) => setF({ leaveOut: w })} />
      <fieldset className="rx-group">
        <legend className="rx-group-label">Good for</legend>
        <div className="rx-pills">
          {GOOD_FOR.map((g) => (
            <CheckPill key={g.tag} label={g.label} checked={f.goodFor.includes(g.tag)} onChange={() => setF({ goodFor: flip(f.goodFor, g.tag) })} />
          ))}
        </div>
      </fieldset>
      <div className="rx-side-foot">
        {anyOn ? (
          <Button tone="ghost" onClick={onClear}>
            Clear filters
          </Button>
        ) : null}
        <Button tone="ghost" onClick={onHidden}>
          {hiddenCount ? `Hidden recipes · ${hiddenCount}` : 'Hidden recipes'}
        </Button>
      </div>
    </div>
  );
}
