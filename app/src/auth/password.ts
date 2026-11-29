import { isCommonPassword } from './commonPasswords';

export const MIN_PASSWORD_LENGTH = 10;

export interface PolicyRule {
  key: 'length' | 'common' | 'personal' | 'match';
  label: string;
  met: boolean;
}

/**
 * The app's password policy (spec §8.0), stricter than the server's 8-char
 * minimum: at least 10 characters, not a common password, and not the email
 * (or its name part) or the user's name.
 */
export function passwordRules(
  password: string,
  { email, name }: { email?: string; name?: string } = {},
): PolicyRule[] {
  const p = password.toLowerCase();
  const personal = [email, email?.split('@')[0], name]
    .map((s) => (s ?? '').trim().toLowerCase())
    .filter((s) => s.length >= 3);
  const isPersonal = personal.some((s) => p === s || p.includes(s));
  return [
    { key: 'length', label: 'At least 10 characters', met: password.length >= MIN_PASSWORD_LENGTH },
    { key: 'common', label: 'Not a common password', met: password.length > 0 && !isCommonPassword(password) },
    { key: 'personal', label: 'Not your email or name', met: password.length > 0 && !isPersonal },
  ];
}

export const allMet = (rules: PolicyRule[]) => rules.every((r) => r.met);

export const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
