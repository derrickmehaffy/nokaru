/**
 * Barcodes as GTINs (docs/reference/barcode-lookup.md §5.1): 8, 12, 13 or 14 digits with a valid
 * check digit. Only a valid one is ever looked up, so a misread never reaches the server.
 */
export const GTIN_LENGTHS = [8, 12, 13, 14] as const;

/** The GS1 check digit of the digits before it (weights 3, 1, … from the right). */
function checkDigitOf(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += d * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** Whether `code` is a GTIN-8, -12, -13 or -14 with the right check digit. */
export function isValidGtin(code: string): boolean {
  if (!/^\d+$/.test(code) || !(GTIN_LENGTHS as readonly number[]).includes(code.length)) return false;
  return checkDigitOf(code.slice(0, -1)) === code.charCodeAt(code.length - 1) - 48;
}

/** A scanned value as a GTIN: digits only (a scanner may add spaces), or null when it isn't one. */
export function gtinOf(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, '');
  return isValidGtin(digits) ? digits : null;
}
