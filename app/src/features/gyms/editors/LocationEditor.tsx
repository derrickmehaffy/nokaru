/** Where the gym is, as free text (brief §1.4): up to 200 characters, no map, no coordinates. */
import { useState } from 'react';

import { gymsCopy } from '../copy';
import { GymField } from '../ui';
import { SaveButton, textOrNull, useGymSave, type EditorProps } from './shared';

export function LocationEditor({ gym, onDone }: EditorProps) {
  const [location, setLocation] = useState(gym.location ?? '');
  const { save, failed } = useGymSave(gym, onDone);
  const submit = () => save({ location: textOrNull(location) });
  return (
    <>
      <GymField
        label={gymsCopy['gyms.location.label']}
        placeholder={gymsCopy['gyms.location.placeholder']}
        value={location}
        maxLength={200}
        onChangeText={setLocation}
        error={failed ? gymsCopy['gyms.saveFailed'] : null}
      />
      <SaveButton onPress={submit} />
    </>
  );
}
