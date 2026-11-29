import { isCommonPassword } from './commonPasswords';

export const MIN_PASSWORD_LENGTH = 10;
/** The server's maximum (contract: PASSWORD_TOO_LONG above 128). */
export const MAX_PASSWORD_LENGTH = 128;

export interface PolicyRule {
  key: 'length' | 'max' | 'common' | 'personal' | 'match';
  label: string;
  met: boolean;
  /** Not shown in the checklist while met (the 128 maximum only appears when exceeded). */
  hiddenWhenMet?: boolean;
}

/**
 * The app's password policy (spec §8.0), stricter than the server's 8-char
 * minimum: 10 to 128 characters, not a common password, and not the email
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
    {
      key: 'max',
      label: '128 characters or fewer',
      met: password.length <= MAX_PASSWORD_LENGTH,
      hiddenWhenMet: true,
    },
    { key: 'common', label: 'Not a common password', met: password.length > 0 && !isCommonPassword(password) },
    { key: 'personal', label: 'Not your email or name', met: password.length > 0 && !isPersonal },
  ];
}

export const allMet = (rules: PolicyRule[]) => rules.every((r) => r.met);

export const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
