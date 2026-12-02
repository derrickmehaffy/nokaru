/** Barcode scanning (#384 P9): the screens' words. New copy, for the PM. */
export const BARCODE_COPY = {
  title: 'Scanned food',
  reading: 'Looking it up…',
  notFound: "That barcode isn't in Open Food Facts yet. Read the label instead.",
  invalid: "That doesn't look like a product barcode. Try again, or read the label.",
  offline: 'Needs a connection to look barcodes up. Read the label, or try again online.',
  limited: 'Too many lookups for now. Read the label, or try again in a minute.',
  unavailable: "Couldn't look that up right now. Read the label, or try again later.",
  readLabel: 'Read the label instead',
  scanAgain: 'Scan again',
  incomplete: 'Open Food Facts marks these numbers incomplete. Check them against the label.',
  meal: 'Meal',
  servings: 'Servings',
  fewer: 'Fewer servings',
  more: 'More servings',
  logNow: 'Log it now',
  saveFood: 'Save to My foods',
  saved: 'Saved to My foods',
  tooManyFoods: 'My foods is full. Delete one to save this.',
  couldntLog: "Couldn't log that. Try again.",
  couldntSave: "Couldn't save that. Try again.",
  dataFrom: 'Data from',
  offLink: 'Open Food Facts, this product',
  odblLink: 'Open Database License (ODbL)',
} as const;

export const OFF_URL = 'https://world.openfoodfacts.org';
export const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
