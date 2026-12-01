/* global beforeEach */
// "One exercise at a time" is on by default in the app (onePage.ts). Most gym-day tests describe
// the full cover list, so every test starts with it OFF; onePage.test.tsx covers the default and
// page mode itself (it removes the key to see the real default).
const Storage = require('expo-sqlite/kv-store').default;
const { ONE_PAGE_KEY, resetOnePageCache } = require('./src/features/gym/onePage');

beforeEach(() => {
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  resetOnePageCache();
});
