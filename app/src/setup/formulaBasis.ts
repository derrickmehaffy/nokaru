/**
 * The calorie formula's basis (owner decision, final): `formulaBasis` is 'male',
 * 'female' or 'average' (docs/contracts/profile.md, server #35). It is the basis of the
 * Mifflin–St Jeor constant and the calorie floor, never an identity: the UI never shows
 * it as one and never says "sex". Types, targets and validation are the shared ones
 * (@nokaru/shared); this module only holds the setup copy and the choices.
 */
import type { FormulaBasis } from '@nokaru/shared';

export type { FormulaBasis };

export const FORMULA_BASES: readonly FormulaBasis[] = ['male', 'female', 'average'];

export const isFormulaBasis = (v: unknown): v is FormulaBasis =>
  typeof v === 'string' && (FORMULA_BASES as readonly string[]).includes(v);

/** UI copy (owner decision; verbatim). */
export const FORMULA_BASIS_COPY = {
  label: 'Body basis for the calorie formula',
  short: 'Formula basis',
  notSure: 'Not sure?',
  help:
    "Pick what best fits your body right now. If you've been on hormone therapy for about a year or more, the option that matches your current hormones is usually closer. This only sets the starting estimate. From week 4, Nokaru adjusts it to your real results.",
  choices: {
    male: 'Male-typical',
    female: 'Female-typical',
    average: 'In between (average)',
  } satisfies Record<FormulaBasis, string>,
} as const;

/** The basis on a profile answer: `formulaBasis`, or the deprecated `sex` mirror (one release). */
export function basisOfProfile(profile: Record<string, unknown>): FormulaBasis | null {
  if (isFormulaBasis(profile.formulaBasis)) return profile.formulaBasis;
  if (isFormulaBasis(profile.sex)) return profile.sex;
  return null;
}
