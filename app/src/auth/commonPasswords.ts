/**
 * Common passwords that would pass the 10-character minimum.
 *
 * Source: entries of 10+ characters that appear near the top of widely
 * published breached-password frequency lists (for example SecLists'
 * `Passwords/Common-Credentials` lists, MIT licence, and the NCSC
 * "100k-most-used" list). A password list is a set of facts; this is a small
 * hand-picked subset, lowercased. Matching is case-insensitive and also catches
 * a single trailing "!" or "." so "Password123!" counts as common.
 */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '1234567890',
  '0123456789',
  '0987654321',
  '9876543210',
  '1111111111',
  '0000000000',
  '1234512345',
  '1122334455',
  '1q2w3e4r5t',
  '1qaz2wsx3edc',
  'qwertyuiop',
  'qwerty1234',
  'qwerty12345',
  'qwerty123456',
  'qwertyuiop1',
  'asdfghjkl1',
  'zxcvbnm123',
  'abcdefghij',
  'abcd123456',
  'abc1234567',
  'password12',
  'password123',
  'password1234',
  'password12345',
  'passw0rd123',
  'p@ssw0rd123',
  'password01',
  'mypassword',
  'mypassword1',
  'iloveyou12',
  'iloveyou123',
  'letmein123',
  'welcome123',
  'welcome1234',
  'football12',
  'football123',
  'baseball12',
  'basketball',
  'basketball1',
  'sunshine12',
  'princess12',
  'starwars12',
  'superman12',
  'dragon1234',
  'monkey1234',
  'michael123',
  'charlie123',
  'trustno1234',
  'changeme123',
  'administrator',
  'admin12345',
  'admin123456',
  'qazwsxedc123',
  'q1w2e3r4t5',
  'q1w2e3r4t5y6',
  '1q2w3e4r5t6y',
  'aaaaaaaaaa',
  'chocolate1',
  'butterfly1',
  'liverpool1',
  'whatever12',
  'computer12',
  'nokaru1234',
  'nokaru12345',
]);

export function isCommonPassword(password: string): boolean {
  const p = password.trim().toLowerCase().replace(/[!.]$/, '');
  return COMMON_PASSWORDS.has(p) || /^(.)\1+$/.test(p);
}
