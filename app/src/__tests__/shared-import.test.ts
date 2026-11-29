// The server's @nokaru/shared lib (server/src/shared) is not merged yet, so the
// real assertion is parked as a todo. Enable it once the lib exists:
//
//   import { computeTargets } from '@nokaru/shared';
//
//   const sampleUser = {
//     sex: 'male',
//     birthDate: '1990-03-10',
//     heightCm: 178,
//     weightKg: 100,
//     activityLevel: 'sedentary',
//     goalWeightKg: 82,
//   };
//
//   expect(computeTargets(sampleUser, '2026-11-28').calories).toBe(1830);

describe('@nokaru/shared import alias', () => {
  it.todo(
    "computeTargets(sampleUser, '2026-11-28').calories === 1830 when imported from '@nokaru/shared'",
  );
});
