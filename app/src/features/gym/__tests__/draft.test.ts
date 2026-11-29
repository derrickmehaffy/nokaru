/**
 * loadDraft drops a corrupt kv draft (QA follow-up from #54): shared weekOf throws on a
 * sequenceNo below 1 or not an integer, so such a draft must never reach the screen.
 */
import Storage from 'expo-sqlite/kv-store';

import { createDraft, DRAFT_KEY, loadDraft } from '../draft';

const UUID = '00000000-0000-4000-8000-000000000001';

function stored(sequenceNo: unknown): void {
  const valid = createDraft({ clientId: UUID, sequenceNo: 3, localDate: '2026-11-28', now: 0, last: {} });
  Storage.setItemSync(DRAFT_KEY, JSON.stringify({ ...valid, sequenceNo }));
}

afterEach(() => Storage.removeItemSync(DRAFT_KEY));

describe('loadDraft', () => {
  it('loads a valid draft', () => {
    stored(3);
    expect(loadDraft()?.sequenceNo).toBe(3);
  });

  it.each([0, -1, 1.5, '2', null, Infinity])('drops a draft whose sequenceNo is %p', (seq) => {
    stored(seq);
    expect(loadDraft()).toBeNull();
  });

  it('drops a draft whose sequenceNo is NaN (stored as null by JSON) or missing', () => {
    const valid = createDraft({ clientId: UUID, sequenceNo: 1, localDate: '2026-11-28', now: 0, last: {} });
    const { sequenceNo: _omit, ...rest } = valid;
    void _omit;
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(rest));
    expect(loadDraft()).toBeNull();
    Storage.setItemSync(DRAFT_KEY, JSON.stringify({ ...valid, sequenceNo: NaN }));
    expect(loadDraft()).toBeNull();
  });
});
