/* global beforeEach */
// "One exercise at a time" is on by default in the app (onePage.ts). Most gym-day tests describe
// the full cover list, so every test starts with it OFF; onePage.test.tsx covers the default and
// page mode itself (it removes the key to see the real default).
const Storage = require('expo-sqlite/kv-store').default;
const { ONE_PAGE_KEY, resetOnePageCache } = require('./src/features/gym/onePage');
// Swipe is the default layout since the owner's decision of 2026-12-18 (workoutLayout.ts). The
// gym-day tests describe the list, so every test starts with List chosen; swipeLayout.test.tsx
// covers the default and Swipe itself (it removes the key to see the real default).
const { WORKOUT_LAYOUT_KEY, resetWorkoutLayoutCache } = require('./src/features/gym/workoutLayout');
// The big number pad (#964) is on by default in the app. The gym-day tests type into the weight field,
// so every test starts with it off; numberPad.test.tsx covers the default and the pad itself.
const { NUMBER_PAD_KEY, resetNumberPadCache } = require('./src/features/gym/numberPad');

beforeEach(() => {
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  resetOnePageCache();
  Storage.setItemSync(WORKOUT_LAYOUT_KEY, 'list');
  resetWorkoutLayoutCache();
  Storage.setItemSync(NUMBER_PAD_KEY, '0');
  resetNumberPadCache();
});
