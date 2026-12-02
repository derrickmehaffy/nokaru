/** Recipe import's words (recipe import design). New user-facing copy: listed in the PR body for the PM. */
export const IMPORT_COPY = {
  entry: 'Import a recipe',
  title: 'Import a recipe',
  hint: 'Take or choose a photo of a recipe: a cookbook page, a card, a screenshot. One photo counts as one estimate. The photo is never kept; you check everything before it is saved.',
  camera: 'Photograph a recipe',
  library: 'Choose a photo',
  reading: 'Reading the recipe…',
  cancel: 'Cancel',
  offline: "Needs a connection: the photo is read by your Nokaru server",
  notRecipe: "That doesn't look like a recipe · try another photo",
  typeInstead: 'Type it instead',
  denied: 'The camera is off for Nokaru · choose a photo instead',
  pickFailed: "Couldn't open that photo · try another",
  failed: "Couldn't read that photo · try again or type the recipe",
  tooManyImports: "That's today's 20 recipe imports · type the recipe or import tomorrow",
  unavailable: "Your server can't read recipe photos yet.",
  sourcePhoto: 'Imported from a photo',
  banner: 'Imported from a photo · check everything before saving',
  cut: (ingredients: number, steps: number) =>
    [ingredients ? `${ingredients} more ingredient${ingredients === 1 ? '' : 's'}` : null, steps ? `${steps} more step${steps === 1 ? '' : 's'}` : null]
      .filter(Boolean)
      .join(' and ') + " didn't fit and weren't imported.",
  sourceLabel: 'Source (optional)',
  sourceA11y: 'Source, optional',
} as const;
