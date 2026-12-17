/**
 * `/recipes/new` and `/recipes/$id/edit`: your own recipe (user-recipes.md §2) in TanStack Form.
 * Ingredients and steps are array fields, reordered with Move up and Move down buttons. Calories and
 * protein are typed, or both left blank for the server to estimate (§3). `/recipes/new?import=1`
 * opens the import panel (recipe-import.md): a link or a photo fills the form for checking.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useForm } from '@tanstack/react-form';
import { MAX_USER_RECIPES, USER_RECIPE_LIMITS as L } from '@nokaru/shared';
import { Button, ConfirmButton, Empty, Field, Input, Loading, Panel, TextArea, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { ApiError } from '../../data/api';
import { uuid, useWrites } from '../../data/store';
import { useImportFlags, useMineOn, useMyRecipes, useRecipe } from './data';
import { editPatch, emptyFields, fieldsOf, FORM_TAG_CHIPS, isMine, newIngredient, newStep, recipeDraft, type FieldKey, type R, type RecipeFields } from './logic';
import { IMPORT_COPY, importLink, importPhoto, linkToSend, type Prefill } from './importing';
import { CheckPill } from './parts';
import { useDeleteRecipe } from './useDelete';

export function NewRecipePage() {
  const search = useSearch({ from: '/recipes/new' });
  const mineOn = useMineOn();
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [importOpen, setImportOpen] = useState(search.import === 1);
  if (!mineOn) return <NotOnServer />;
  return (
    <>
      <Editor key={prefill ? prefill.banner + prefill.fields.title : 'new'} initial={prefill?.fields ?? null} banner={prefill?.banner ?? null} onImport={() => setImportOpen(true)} />
      <ImportPanel
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onRead={(p) => {
          setPrefill(p);
          setImportOpen(false);
        }}
      />
    </>
  );
}

export function EditRecipePage() {
  const { id } = useParams({ from: '/recipes/$id/edit' });
  const { recipe, loading } = useRecipe(id);
  const mineOn = useMineOn();
  if (!mineOn) return <NotOnServer />;
  if (!recipe) return loading ? <Loading label="Loading the recipe" /> : <Empty title="This recipe isn’t yours to edit, or it was deleted." action={<Link to="/recipes">Back to Recipes</Link>} />;
  if (!isMine(recipe)) return <Empty title="Library recipes can’t be edited." action={<Link to="/recipes/$id" params={{ id }}>Back to the recipe</Link>} />;
  return <Editor key={recipe.documentId} recipe={recipe} initial={fieldsOf(recipe.mine.row)} banner={null} />;
}

function NotOnServer() {
  return <Empty title="Your server doesn’t have My recipes yet." action={<Link to="/recipes">Back to Recipes</Link>} />;
}

const FIELD_ORDER: FieldKey[] = ['title', 'servings', 'prepMinutes', 'calories', 'protein', 'ingredients', 'steps'];
/** Where focus goes for a field's error. */
const FIELD_SELECTOR: Record<FieldKey, string> = {
  title: '[data-field="title"]',
  servings: '[data-field="servings"]',
  prepMinutes: '[data-field="prepMinutes"]',
  calories: '[data-field="calories"]',
  protein: '[data-field="protein"]',
  ingredients: '#rx-ing-0-name',
  steps: '#rx-step-0',
};

function Editor({ recipe, initial, banner, onImport }: { recipe?: R & { mine: NonNullable<R['mine']> }; initial: RecipeFields | null; banner: string | null; onImport?: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const writes = useWrites();
  const mineCount = useMyRecipes().length;
  const importFlags = useImportFlags();
  const removeRecipe = useDeleteRecipe();
  const [tried, setTried] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const editing = !!recipe;

  const form = useForm({
    defaultValues: initial ?? emptyFields(),
    onSubmit: async ({ value }) => {
      setFormError(null);
      const r = recipeDraft(value);
      if ('errors' in r) return;
      try {
        if (recipe) {
          await writes.update('user-recipes', recipe.documentId, editPatch(r.draft, recipe.mine.row));
          toast.toast('Recipe saved');
          void navigate({ to: '/recipes/$id', params: { id: recipe.documentId } });
        } else {
          if (mineCount >= MAX_USER_RECIPES) {
            setFormError(`You have ${MAX_USER_RECIPES} recipes, the most there can be. Delete one to add another.`);
            return;
          }
          const row = await writes.create('user-recipes', { ...r.draft, clientId: uuid() });
          const estimated = r.draft.caloriesPerServing == null;
          toast.toast(estimated ? (row.caloriesPerServing != null ? 'Recipe added · calories estimated' : 'Recipe added · add calories when you can') : 'Recipe added');
          void navigate({ to: '/recipes/$id', params: { id: row.documentId } });
        }
      } catch (e) {
        if (e instanceof ApiError && e.code === 'too_many_user_recipes') setFormError(`You have ${MAX_USER_RECIPES} recipes, the most there can be. Delete one to add another.`);
        else setFormError(null);
        toast.fail(e);
      }
    },
  });

  const submit = () => {
    setTried(true);
    const r = recipeDraft(form.state.values);
    if ('errors' in r) {
      // Focus the first field with a problem, so the keyboard lands on it
      const first = FIELD_ORDER.find((k) => r.errors[k]);
      if (first) window.setTimeout(() => document.querySelector<HTMLElement>(FIELD_SELECTOR[first])?.focus(), 0);
      return;
    }
    void form.handleSubmit();
  };

  return (
    <div className="rx-page rx-editor">
      {recipe ? (
        <Link to="/recipes/$id" params={{ id: recipe.documentId }} className="rx-back">
          <Icon name="back" size={18} />
          {recipe.title}
        </Link>
      ) : (
        <Link to="/recipes" className="rx-back">
          <Icon name="back" size={18} />
          Recipes
        </Link>
      )}
      <PageHead
        title={editing ? 'Edit recipe' : 'New recipe'}
        sub={editing ? 'Changes save to your account.' : 'Only you can see your recipes.'}
        actions={!editing && onImport && (importFlags.url || importFlags.photo) ? <Button icon="download" onClick={onImport}>Import a recipe</Button> : undefined}
      />
      {banner ? (
        <p className="rx-banner" role="status">
          <Icon name="info" size={18} />
          {banner}
        </p>
      ) : null}

      <form.Subscribe selector={(s) => s.values}>
        {(values) => {
          const res = tried ? recipeDraft(values) : null;
          const errors: Partial<Record<FieldKey, string>> = res && 'errors' in res ? res.errors : {};
          return (
            <form
              className="rx-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <div className="rx-form-main">
                <section className="card rx-form-sec" aria-labelledby="rx-basics-h">
                  <h2 id="rx-basics-h" className="t-section">
                    About it
                  </h2>
                  <form.Field name="title">
                    {(f) => (
                      <Field label="Name" error={errors.title}>
                        {(p) => <Input {...p} data-field="title" value={f.state.value} maxLength={L.title} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} autoComplete="off" />}
                      </Field>
                    )}
                  </form.Field>
                  <form.Field name="summary">
                    {(f) => (
                      <Field label="About it (optional)">
                        {(p) => <TextArea {...p} value={f.state.value} maxLength={L.summary} rows={2} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />}
                      </Field>
                    )}
                  </form.Field>
                  <div className="rx-two">
                    <form.Field name="servings">
                      {(f) => (
                        <Field label="Servings it makes" error={errors.servings}>
                          {(p) => <Input {...p} data-field="servings" inputMode="decimal" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />}
                        </Field>
                      )}
                    </form.Field>
                    <form.Field name="prepMinutes">
                      {(f) => (
                        <Field label="Prep minutes" error={errors.prepMinutes}>
                          {(p) => <Input {...p} data-field="prepMinutes" inputMode="numeric" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />}
                        </Field>
                      )}
                    </form.Field>
                  </div>
                  <form.Field name="tags">
                    {(f) => (
                      <fieldset className="rx-group">
                        <legend className="rx-group-label">Tags</legend>
                        <div className="rx-pills">
                          {FORM_TAG_CHIPS.map((c) => (
                            <CheckPill
                              key={c.tag}
                              label={c.label}
                              checked={f.state.value.includes(c.tag)}
                              onChange={(on) => f.handleChange(on ? [...f.state.value, c.tag] : f.state.value.filter((t) => t !== c.tag))}
                            />
                          ))}
                        </div>
                        <p className="field-hint">Quick is added for you when prep is 30 minutes or less.</p>
                      </fieldset>
                    )}
                  </form.Field>
                </section>

                <section className="card rx-form-sec" aria-labelledby="rx-numbers-h">
                  <h2 id="rx-numbers-h" className="t-section">
                    A serving
                  </h2>
                  <p className="field-hint">Type both, or leave both blank and Nokaru estimates them from the ingredients when you save.</p>
                  <div className="rx-two">
                    <form.Field name="calories">
                      {(f) => (
                        <Field label="Calories (kcal)" error={errors.calories}>
                          {(p) => <Input {...p} data-field="calories" inputMode="numeric" placeholder="Estimate" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />}
                        </Field>
                      )}
                    </form.Field>
                    <form.Field name="protein">
                      {(f) => (
                        <Field label="Protein (g)" error={errors.protein}>
                          {(p) => <Input {...p} data-field="protein" inputMode="decimal" placeholder="Estimate" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />}
                        </Field>
                      )}
                    </form.Field>
                  </div>
                  {editing ? <p className="field-hint">Changing the servings it makes keeps the recipe’s total: the per-serving numbers change with it.</p> : null}
                  <form.Field name="source">
                    {(f) => (
                      <Field label="Source (optional)" hint="Where it came from: a book, a site, a friend.">
                        {(p) => <Input {...p} value={f.state.value} maxLength={L.source} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />}
                      </Field>
                    )}
                  </form.Field>
                </section>
              </div>

              <div className="rx-form-lists">
                <section className="card rx-form-sec" aria-labelledby="rx-ing-edit-h">
                  <h2 id="rx-ing-edit-h" className="t-section">
                    Ingredients
                  </h2>
                  {errors.ingredients ? (
                    <p className="field-error" role="alert">
                      {errors.ingredients}
                    </p>
                  ) : null}
                  <form.Field name="ingredients" mode="array">
                    {(arr) => (
                      <>
                        <ol className="rx-edit-list">
                          {arr.state.value.map((row, i) => (
                            <li key={row.id} className="rx-edit-row rx-ing-row">
                              <form.Field name={`ingredients[${i}].qty`}>
                                {(f) => (
                                  <input
                                    className="input rx-ing-qty"
                                    aria-label={`Amount, ingredient ${i + 1}`}
                                    placeholder="Amount"
                                    maxLength={L.ingredientQty}
                                    value={f.state.value}
                                    onChange={(e) => f.handleChange(e.target.value)}
                                    onBlur={f.handleBlur}
                                  />
                                )}
                              </form.Field>
                              <form.Field name={`ingredients[${i}].name`}>
                                {(f) => (
                                  <input
                                    id={`rx-ing-${i}-name`}
                                    className="input rx-ing-name"
                                    aria-label={`Ingredient ${i + 1}`}
                                    placeholder="Ingredient"
                                    maxLength={L.ingredientName}
                                    value={f.state.value}
                                    onChange={(e) => f.handleChange(e.target.value)}
                                    onBlur={f.handleBlur}
                                    onKeyDown={(e) => {
                                      // Enter on the last row adds the next one
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (i === arr.state.value.length - 1 && arr.state.value.length < L.ingredients) {
                                          arr.pushValue(newIngredient());
                                          window.setTimeout(() => document.getElementById(`rx-ing-${i + 1}-name`)?.focus(), 0);
                                        }
                                      }
                                    }}
                                  />
                                )}
                              </form.Field>
                              <RowTools
                                what={`ingredient ${i + 1}`}
                                index={i}
                                count={arr.state.value.length}
                                onMove={(to) => arr.moveValue(i, to)}
                                onRemove={() => arr.removeValue(i)}
                                minRows={1}
                              />
                            </li>
                          ))}
                        </ol>
                        <Button
                          icon="plus"
                          disabled={arr.state.value.length >= L.ingredients}
                          onClick={() => {
                            arr.pushValue(newIngredient());
                            window.setTimeout(() => document.getElementById(`rx-ing-${arr.state.value.length - 1}-name`)?.focus(), 0);
                          }}
                        >
                          Add an ingredient
                        </Button>
                      </>
                    )}
                  </form.Field>
                </section>

                <section className="card rx-form-sec" aria-labelledby="rx-steps-edit-h">
                  <h2 id="rx-steps-edit-h" className="t-section">
                    Steps (optional)
                  </h2>
                  {errors.steps ? (
                    <p className="field-error" role="alert">
                      {errors.steps}
                    </p>
                  ) : null}
                  <form.Field name="steps" mode="array">
                    {(arr) => (
                      <>
                        <ol className="rx-edit-list">
                          {arr.state.value.map((row, i) => (
                            <li key={row.id} className="rx-edit-row rx-step-row">
                              <span className="rx-step-n num" aria-hidden="true">
                                {i + 1}
                              </span>
                              <form.Field name={`steps[${i}].text`}>
                                {(f) => (
                                  <textarea
                                    id={`rx-step-${i}`}
                                    className="input rx-step-text"
                                    aria-label={`Step ${i + 1}`}
                                    rows={2}
                                    maxLength={L.step}
                                    value={f.state.value}
                                    onChange={(e) => f.handleChange(e.target.value)}
                                    onBlur={f.handleBlur}
                                  />
                                )}
                              </form.Field>
                              <RowTools what={`step ${i + 1}`} index={i} count={arr.state.value.length} onMove={(to) => arr.moveValue(i, to)} onRemove={() => arr.removeValue(i)} minRows={0} />
                            </li>
                          ))}
                        </ol>
                        <Button
                          icon="plus"
                          disabled={arr.state.value.length >= L.steps}
                          onClick={() => {
                            arr.pushValue(newStep());
                            window.setTimeout(() => document.getElementById(`rx-step-${arr.state.value.length - 1}`)?.focus(), 0);
                          }}
                        >
                          Add a step
                        </Button>
                      </>
                    )}
                  </form.Field>
                </section>
              </div>

              <div className="rx-form-foot">
                {formError ? (
                  <p className="field-error" role="alert">
                    {formError}
                  </p>
                ) : tried && Object.keys(errors).length ? (
                  <p className="field-error" role="alert">
                    {`Check ${Object.keys(errors).length === 1 ? 'the field' : 'the fields'} marked above.`}
                  </p>
                ) : null}
                <form.Subscribe selector={(s) => s.isSubmitting}>
                  {(submitting) => (
                    <Button type="submit" tone="primary" busy={submitting}>
                      {editing ? 'Save recipe' : 'Add recipe'}
                    </Button>
                  )}
                </form.Subscribe>
                {recipe ? (
                  <Link to="/recipes/$id" params={{ id: recipe.documentId }} className="btn btn-ghost">
                    Cancel
                  </Link>
                ) : (
                  <Link to="/recipes" className="btn btn-ghost">
                    Cancel
                  </Link>
                )}
                {recipe ? (
                  <span className="rx-foot-end">
                    <ConfirmButton confirmLabel="Delete it" onConfirm={() => void removeRecipe(recipe, { goTo: '/recipes' })}>
                      <Icon name="trash" size={18} />
                      Delete recipe
                    </ConfirmButton>
                  </span>
                ) : null}
              </div>
            </form>
          );
        }}
      </form.Subscribe>
    </div>
  );
}

/** Move up, Move down and Remove for one row; focus follows the row it moved. */
function RowTools({ what, index, count, onMove, onRemove, minRows }: { what: string; index: number; count: number; onMove: (to: number) => void; onRemove: () => void; minRows: number }) {
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const move = (to: number, keep: 'up' | 'down') => {
    onMove(to);
    // The row's DOM node moves with it (keyed by id), so its buttons keep focus; at an end, the other one takes it
    window.setTimeout(() => {
      const atTop = to === 0;
      const atBottom = to === count - 1;
      if (keep === 'up' && atTop) downRef.current?.focus();
      else if (keep === 'down' && atBottom) upRef.current?.focus();
    }, 0);
  };
  return (
    <span className="rx-row-tools">
      <button ref={upRef} type="button" className="icon-btn" aria-label={`Move ${what} up`} disabled={index === 0} onClick={() => move(index - 1, 'up')}>
        <Icon name="chevron" size={18} />
      </button>
      <button ref={downRef} type="button" className="icon-btn rx-down" aria-label={`Move ${what} down`} disabled={index === count - 1} onClick={() => move(index + 1, 'down')}>
        <Icon name="chevron" size={18} />
      </button>
      <button type="button" className="icon-btn" aria-label={`Remove ${what}`} disabled={count <= Math.max(1, minRows)} onClick={onRemove}>
        <Icon name="close" size={18} />
      </button>
    </span>
  );
}

function ImportPanel({ open, onClose, onRead }: { open: boolean; onClose: () => void; onRead: (p: Prefill) => void }) {
  const flags = useImportFlags();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState<'link' | 'photo' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    if (!open) setMessage(null);
  }, [open]);

  const fromLink = async () => {
    const check = linkToSend(link);
    if (!check.ok) return setMessage(check.message);
    setBusy('link');
    setMessage(null);
    const r = await importLink(check.url);
    setBusy(null);
    if (r.ok) {
      setLink('');
      onRead(r.prefill);
    } else setMessage(r.message);
  };
  const fromPhoto = async () => {
    if (!file) return;
    setBusy('photo');
    setMessage(null);
    const r = await importPhoto(file);
    setBusy(null);
    if (r.ok) {
      setFile(null);
      onRead(r.prefill);
    } else setMessage(r.message);
  };

  const none = !flags.url && !flags.photo;
  let body: ReactNode;
  if (none) body = <p>{IMPORT_COPY.unavailable}</p>;
  else
    body = (
      <>
        <p className="muted">Nothing is saved until you check the recipe and press Add recipe.</p>
        {flags.url ? (
          <form
            className="rx-import-sec"
            onSubmit={(e) => {
              e.preventDefault();
              void fromLink();
            }}
          >
            <Field label={IMPORT_COPY.linkLabel} hint={IMPORT_COPY.linkHint}>
              {(p) => <Input {...p} type="url" inputMode="url" placeholder="https://…" value={link} onChange={(e) => setLink(e.target.value)} autoComplete="off" />}
            </Field>
            <Button type="submit" tone="primary" busy={busy === 'link'} disabled={!!busy || !link.trim()}>
              {busy === 'link' ? IMPORT_COPY.linkReading : IMPORT_COPY.linkImport}
            </Button>
          </form>
        ) : null}
        {flags.photo ? (
          <div className="rx-import-sec">
            <Field label={IMPORT_COPY.photoLabel} hint={IMPORT_COPY.photoHint}>
              {(p) => <input {...p} type="file" accept="image/jpeg,image/png" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}
            </Field>
            <Button busy={busy === 'photo'} disabled={!!busy || !file} onClick={() => void fromPhoto()}>
              {busy === 'photo' ? IMPORT_COPY.reading : IMPORT_COPY.photoImport}
            </Button>
          </div>
        ) : null}
        {message ? (
          <p className="field-error" role="alert">
            {message}
          </p>
        ) : null}
      </>
    );
  return (
    <Panel open={open} onClose={onClose} title={IMPORT_COPY.title}>
      {body}
    </Panel>
  );
}
