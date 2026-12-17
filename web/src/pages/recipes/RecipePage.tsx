/**
 * `/recipes/$id`: one recipe (REC-01, REC-02). Ingredients with a servings scaler, steps, the
 * per-serving numbers, and "I made this", which logs the recipe's own numbers at the servings eaten
 * as one exact meal (`source: 'recipe'`, the recipe's documentId), with Undo. Favourite, "Not for
 * me" (library recipes) or Edit and Delete (your own).
 */
import { useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { defaultSlot, localDateOf, type Slot } from '@nokaru/shared';
import { Button, ButtonLink, ConfirmButton, Loading, Stepper, useToast } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { useWrites } from '../../data/store';
import { ApiError } from '../../data/api';
import { useLeftToday, usePrefs, useRecipe, useUserDay } from './data';
import {
  fitOf,
  fitText,
  groupThousands,
  isMine,
  MAX_RECIPE_SERVINGS,
  RECIPE_SERVING_STEP,
  recipeAt,
  recipeMeal,
  servingsText,
  servingsWord,
  TAG_LABEL,
  type R,
  type RecipeTag,
} from './logic';
import { scaleQty } from './scale';
import { RadioPill, StarButton, TagChips } from './parts';
import { useDeleteRecipe } from './useDelete';

const SLOT_LABEL: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
const SLOTS: Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export function RecipePage() {
  const { id } = useParams({ from: '/recipes/$id' });
  const { recipe, loading } = useRecipe(id);
  if (!recipe) {
    return (
      <div className="rx-page">
        <BackLink />
        {loading ? <Loading label="Loading the recipe" /> : <p className="empty-state">This recipe isn’t available. It may have been deleted.</p>}
      </div>
    );
  }
  return <Detail key={recipe.documentId} recipe={recipe} />;
}

function BackLink() {
  return (
    <Link to="/recipes" className="rx-back">
      <Icon name="back" size={18} />
      Recipes
    </Link>
  );
}

function Detail({ recipe }: { recipe: R }) {
  const toast = useToast();
  const navigate = useNavigate();
  const writes = useWrites();
  const prefs = usePrefs();
  const left = useLeftToday();
  const { tz } = useUserDay();
  const own = isMine(recipe) ? recipe.mine : null;
  const canLog = !own || own.numbers;
  const favourite = prefs.favourites.includes(recipe.documentId);
  const removeRecipe = useDeleteRecipe();

  // The ingredients' scaler: how many servings to make (display only, never stored)
  const [makes, setMakes] = useState(recipe.servings);
  const factor = recipe.servings > 0 ? makes / recipe.servings : 1;
  // The log: servings eaten and the meal, which starts at the time of day as everywhere else
  const [eaten, setEaten] = useState(1);
  const [slot, setSlot] = useState<Slot>(() => defaultSlot(new Date(), tz));
  const [busy, setBusy] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const at = recipeAt(recipe, eaten);
  const fit = left && canLog ? fitOf(recipe, left, eaten) : null;

  const made = async () => {
    setBusy(true);
    const now = new Date();
    try {
      const meal = recipeMeal(recipe, eaten);
      const row = await writes.create('meal-entries', { ...meal, eatenAt: now.toISOString(), localDate: localDateOf(now, tz), slot });
      toast.toast(`Added to ${SLOT_LABEL[slot]}`, {
        label: 'Undo',
        run: () => void writes.remove('meal-entries', row.documentId).then(() => toast.toast('Meal removed'), toast.fail),
      });
      setEaten(1);
    } catch (e) {
      toast.fail(e);
    }
    setBusy(false);
  };

  const star = () =>
    prefs.toggleFavourite(recipe.documentId).then(
      () => toast.toast(favourite ? 'Removed from favourites' : 'Added to favourites. It shows on Today.'),
      (e) => toast.fail(e),
    );

  const hide = async () => {
    const wasFavourite = favourite;
    try {
      await prefs.hide(recipe.documentId);
      void navigate({ to: '/recipes' });
      toast.toast(`${recipe.title} hidden`, { label: 'Undo', run: () => void prefs.restore(recipe.documentId, wasFavourite).catch(toast.fail) });
    } catch (e) {
      toast.fail(e);
    }
  };

  const estimateAgain = async () => {
    if (!own) return;
    setEstimating(true);
    try {
      const row = await writes.update('user-recipes', recipe.documentId, { reestimate: true });
      const ok = row.caloriesPerServing != null && row.proteinPerServing != null;
      toast.toast(ok ? 'Calories estimated' : 'Couldn’t estimate the calories. Add them yourself, or try again later.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) toast.toast('Couldn’t estimate right now: today’s estimates may be used up. Try again later.');
      else toast.fail(e);
    }
    setEstimating(false);
  };

  const scaledNote = Math.abs(factor - 1) > 1e-6;

  return (
    <div className="rx-page rx-detail">
      <BackLink />
      <header className="rx-head">
        <div className="rx-head-main">
          <p className="rx-eyebrow">{own ? (own.byClaude ? 'Your recipe · Added by Claude' : 'Your recipe') : 'Recipe'}</p>
          <h1>{recipe.title}</h1>
          <TagChips tags={recipe.tags} label={(t) => TAG_LABEL[t as RecipeTag] ?? t} />
          {recipe.summary ? <p className="rx-summary">{recipe.summary}</p> : null}
          {own?.source ? <p className="muted rx-source">{own.source}</p> : null}
        </div>
        <div className="rx-head-actions">
          <StarButton on={favourite} title={recipe.title} onToggle={() => void star()} />
          {own ? (
            <>
              <ButtonLink to={`/recipes/${recipe.documentId}/edit`} icon="edit">
                Edit
              </ButtonLink>
              <ConfirmButton confirmLabel="Delete it" onConfirm={() => void removeRecipe(recipe, { goTo: '/recipes' })}>
                <Icon name="trash" size={18} />
                Delete
              </ConfirmButton>
            </>
          ) : (
            <Button tone="ghost" onClick={() => void hide()}>
              Not for me
            </Button>
          )}
        </div>
      </header>

      {canLog ? (
        <dl className="rx-stats" aria-label="A serving">
          <div>
            <dt>kcal a serving</dt>
            <dd className="t-hero">{groupThousands(recipe.caloriesPerServing)}</dd>
          </div>
          <div>
            <dt>g protein</dt>
            <dd className="t-hero rx-protein">{servingsText(Math.round(recipe.proteinPerServing * 10) / 10)}</dd>
          </div>
          <div>
            <dt>min prep</dt>
            <dd className="t-hero">{recipe.prepMinutes || '–'}</dd>
          </div>
          <div>
            <dt>makes</dt>
            <dd className="t-hero">{servingsText(recipe.servings)}</dd>
          </div>
        </dl>
      ) : (
        <section className="card rx-nonum" aria-label="Calories">
          <p>{own?.estimate?.status === 'failed' ? 'Couldn’t estimate the calories. Add them yourself, or try again.' : 'No calories yet.'}</p>
          <div className="rx-row">
            <ButtonLink to={`/recipes/${recipe.documentId}/edit`} tone="primary" icon="edit">
              Add calories
            </ButtonLink>
            <Button busy={estimating} onClick={() => void estimateAgain()}>
              {estimating ? 'Estimating…' : 'Estimate again'}
            </Button>
          </div>
        </section>
      )}

      <div className="rx-cols">
        <section className="card rx-ingredients" aria-labelledby="rx-ing-h">
          <div className="rx-sec-head">
            <h2 id="rx-ing-h" className="t-section">
              Ingredients
            </h2>
            <Stepper label="Servings" value={makes} onChange={setMakes} step={recipe.servings % 1 === 0 ? 1 : 0.5} min={0.5} max={50} decimals={1} />
          </div>
          <p className="muted rx-scale-note" aria-live="polite">
            {scaledNote ? `Scaled to ${servingsWord(makes)} (the recipe makes ${servingsText(recipe.servings)}).` : `Makes ${servingsWord(recipe.servings)}.`}
            {scaledNote ? (
              <>
                {' '}
                <button type="button" className="rx-linkbtn" onClick={() => setMakes(recipe.servings)}>
                  Reset
                </button>
              </>
            ) : null}
          </p>
          <ul className="rx-ing-list">
            {recipe.ingredients.map((i, n) => (
              <li key={n}>
                <span className="rx-qty num">{scaleQty(i.qty, factor)}</span>
                <span>{i.name}</span>
              </li>
            ))}
          </ul>
        </section>

        {recipe.steps.length ? (
          <section className="card rx-steps" aria-labelledby="rx-steps-h">
            <h2 id="rx-steps-h" className="t-section">
              Steps
            </h2>
            <ol className="rx-step-list">
              {recipe.steps.map((s, n) => (
                <li key={n}>
                  <span className="rx-step-n num" aria-hidden="true">
                    {n + 1}
                  </span>
                  <p>{s}</p>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <aside className="card rx-log" aria-labelledby="rx-log-h">
          <h2 id="rx-log-h" className="t-title">
            Log it
          </h2>
          {canLog ? (
            <>
              <fieldset className="rx-group">
                <legend className="rx-group-label">Meal</legend>
                <div className="rx-pills">
                  {SLOTS.map((s) => (
                    <RadioPill key={s} name="rx-slot" label={SLOT_LABEL[s]} checked={slot === s} onChange={() => setSlot(s)} />
                  ))}
                </div>
              </fieldset>
              <Stepper label="Servings eaten" value={eaten} onChange={setEaten} step={RECIPE_SERVING_STEP} min={RECIPE_SERVING_STEP} max={MAX_RECIPE_SERVINGS} decimals={1} />
              <p className="rx-total" aria-live="polite">
                <span className="num">{groupThousands(at.calories)}</span> kcal · <span className="num rx-protein">{servingsText(at.proteinG)}</span> g protein
                {fit ? <span className="muted">{` · ${fitText(fit)}`}</span> : null}
              </p>
              <Button tone="primary" busy={busy} onClick={() => void made()}>
                I made this
              </Button>
              <p className="field-hint">{`Logs ${servingsWord(eaten)} to ${SLOT_LABEL[slot]} today, with this recipe’s numbers.`}</p>
            </>
          ) : (
            <p className="muted">Add calories to log this recipe.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

