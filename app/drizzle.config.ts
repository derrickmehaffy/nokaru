import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  driver: 'expo',
  schema: ['./src/data/schema.ts', './src/features/gym/schema.ts', './src/features/gym/inclineSchema.ts', './src/features/gyms/schema.ts', './src/features/checkin/schema.ts', './src/features/health/schema.ts', './src/features/water/schema.ts', './src/features/foods/schema.ts', './src/features/activity/schema.ts', './src/features/recipes/mine/schema.ts', './src/features/health/sleep/schema.ts', './src/features/progress/body/schema.ts', './src/features/progress/body/photos/schema.ts', './src/features/gym/keptLiftsSchema.ts', './src/features/gym/trainingPlansSchema.ts', './src/features/pauses/schema.ts', './src/features/daytags/schema.ts', './src/features/gym/warmupTemplatesSchema.ts'],
  out: './drizzle',
});
