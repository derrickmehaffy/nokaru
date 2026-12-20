/**
 * #955: a session's importedFrom is written once by the import endpoint. Sync requests it only while
 * the server announces liftImport, and never sends it (an ordinary write can't set or change it).
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';

import { pushData, requestFields } from '../sync';

afterEach(() => resetAppConfig());

it('requested only with liftImport', () => {
  useAppConfig.setState({ liftImport: false });
  expect(requestFields('workout_sessions')).not.toContain('importedFrom');
  useAppConfig.setState({ liftImport: true });
  expect(requestFields('workout_sessions')).toContain('importedFrom');
});

it('never sent, flag on or off', () => {
  for (const liftImport of [false, true]) {
    useAppConfig.setState({ liftImport });
    const out = pushData('workout_sessions', { notes: 'x', importedFrom: 'strong', setsRev: 3 });
    expect(out).toEqual({ notes: 'x' });
  }
});
